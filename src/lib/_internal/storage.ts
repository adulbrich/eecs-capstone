import { randomUUID } from "node:crypto";
import type { S3ClientConfig } from "@aws-sdk/client-s3";
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { redactQueryError } from "#/lib/_internal/redact-query-error";
import { INVALID_IMAGE } from "#/lib/image-upload-policy";

const DEFAULT_REGION = "us-east-1";

/**
 * Builds the S3 client config from the environment.
 *
 * Locally we talk to RustFS via a custom `S3_ENDPOINT` with static keys.
 * In production no `S3_ENDPOINT`/keys are set, so we omit `credentials`
 * entirely and let the SDK's default chain pick up the ECS **task role**.
 * Passing empty-string credentials (the previous behavior) would defeat
 * the task role, so the keys are only included when actually present.
 */
export function buildS3Config(
  env: NodeJS.ProcessEnv = process.env
): S3ClientConfig {
  const endpoint = env.S3_ENDPOINT;
  const accessKeyId = env.S3_ACCESS_KEY;
  const secretAccessKey = env.S3_SECRET_KEY;
  return {
    region: env.S3_REGION ?? DEFAULT_REGION,
    ...(endpoint ? { endpoint, forcePathStyle: true } : {}),
    ...(accessKeyId && secretAccessKey
      ? { credentials: { accessKeyId, secretAccessKey } }
      : {}),
  };
}

export interface StorageConfig {
  bucket: string;
  clientConfig: S3ClientConfig;
}

/**
 * `buildS3Config` stays separate and exported because its return type is the
 * SDK's own `S3ClientConfig`, which has no room for a bucket name. This is the
 * pairing of the two, so the bucket stops being the one storage variable read
 * inline at the point of use.
 */
export function buildStorageConfig(
  env: NodeJS.ProcessEnv = process.env
): StorageConfig {
  // No default. One used to name the local bucket, which meant a production
  // task with the variable missing from its definition would quietly read and
  // write a bucket of that name, and a wrong bucket is a worse failure than a
  // missing one. Production refuses to boot without it (see
  // `src/nitro/config-check.ts`); everywhere else the first upload fails with
  // the variable's name.
  const bucket = env.S3_BUCKET?.trim();
  if (!bucket) {
    throw new Error("S3_BUCKET is not set, so there is no bucket to store to");
  }
  return {
    bucket,
    clientConfig: buildS3Config(env),
  };
}

export interface ObjectStorage {
  copy: (fromKey: string, toKey: string) => Promise<void>;
  delete: (key: string) => Promise<void>;
  put: (key: string, body: Buffer, contentType: string) => Promise<void>;
}

/**
 * The SDK's default handler sets no request timeout, so without these a
 * stalled S3 call holds whatever awaits it for as long as the socket stays
 * open, the shape #618 fixed for Bedrock (#621). The signal is shared by
 * every attempt, so a stall costs the timeout plus the SDK's retry backoff,
 * a few hundred milliseconds, rather than a fresh timeout per retry.
 *
 * Sized from the September 2026 ALB logs: the twelve image uploads took 0.8 s
 * to 2.5 s end to end, and that covers receiving the body, Sharp, this put
 * and the row write. The put itself goes from the task to S3 in one region
 * with a body already in memory and already shrunk by Sharp; the slow client
 * link ADR-0043 allows 60 s for is on the other side of the ALB. 20 s is
 * eight times the slowest whole request and still leaves the request inside
 * the ALB's 60 s idle timeout. A delete sends no body.
 */
export const S3_PUT_TIMEOUT_MS = 20_000;
export const S3_DELETE_TIMEOUT_MS = 5000;
/**
 * A copy runs inside S3 and sends no body, but it moves a whole image, so it
 * gets twice a delete's bound rather than an upload's. Whoever duplicates a
 * project waits on it (#489), and past it the draft is made with no image.
 */
export const S3_COPY_TIMEOUT_MS = 10_000;

class S3Storage implements ObjectStorage {
  private readonly bucket: string;
  private readonly client: S3Client;

  constructor(bucket: string, client: S3Client) {
    this.bucket = bucket;
    this.client = client;
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
      { abortSignal: AbortSignal.timeout(S3_PUT_TIMEOUT_MS) }
    );
  }

  /** Within the bucket. The object's content type is copied with it. */
  async copy(fromKey: string, toKey: string): Promise<void> {
    await this.client.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        // The one S3 input the SDK does not encode. A key reaches here only
        // through `copyOwnedObject`, whose `owns` check admits nothing that
        // needs encoding.
        CopySource: `${this.bucket}/${fromKey}`,
        Key: toKey,
      }),
      { abortSignal: AbortSignal.timeout(S3_COPY_TIMEOUT_MS) }
    );
  }

  async delete(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
      { abortSignal: AbortSignal.timeout(S3_DELETE_TIMEOUT_MS) }
    );
  }
}

/** The storage over a given client, so a test can hand it one. */
export function createObjectStorage(
  bucket: string,
  client: S3Client
): ObjectStorage {
  return new S3Storage(bucket, client);
}

let _instance: ObjectStorage | null = null;

export function getObjectStorage(): ObjectStorage {
  if (_instance) {
    return _instance;
  }
  const config = buildStorageConfig();
  _instance = createObjectStorage(
    config.bucket,
    new S3Client(config.clientConfig)
  );
  return _instance;
}

/**
 * The keys one row's images live under, the only way to mint a new one, and
 * the only test for whether a key belongs here.
 *
 * All three together on purpose. Both the delete below and the write guard
 * refuse any key outside the space, so a key layout that changed in the
 * builder but not at either check would turn cleanup into a permanent silent
 * no-op and let a caller write a key the row does not own. Handing out one
 * object means there is no second spelling to forget.
 */
export interface KeySpace {
  newKey: () => string;
  owns: (key: string) => boolean;
  readonly prefix: string;
}

/**
 * One plain filename directly under the prefix: letters, digits, underscore or
 * hyphen, one dot, an alphanumeric extension. Looser than the `<uuid>.webp`
 * `newKey` mints, because a key that names nothing in the bucket is a broken
 * image rather than a leak, so demanding a uuid buys nothing and would force
 * every test to mint one to say anything.
 *
 * What it does buy is one honest meaning for "inside this space".
 * `startsWith(prefix)` accepts `projects/<own-id>/../<other-id>/x.webp`, which
 * is a distinct key in S3 so it destroys nothing, and it is not the
 * third-party fetch #162 is about either: it renders ANOTHER row's image out
 * of this app's own bucket, because a browser normalizes the path. A content
 * integrity nit on its own, but it means the prefix alone does not mean what
 * it looks like it means, and both call sites read this one predicate.
 */
const OWNED_FILENAME = /^[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/u;

function keySpace(prefix: string): KeySpace {
  return {
    prefix,
    newKey: () => `${prefix}${randomUUID()}.webp`,
    owns: (key) =>
      key.startsWith(prefix) && OWNED_FILENAME.test(key.slice(prefix.length)),
  };
}

export const projectImageKeys = (projectId: string): KeySpace =>
  keySpace(`projects/${projectId}/`);

export const avatarKeys = (userId: string): KeySpace =>
  keySpace(`avatars/${userId}/`);

export const inventoryImageKeys = (itemId: string): KeySpace =>
  keySpace(`inventory/${itemId}/`);

/**
 * Copies one row's object into another row's space and returns the new key, or
 * null when there is no copy to point at. The new row must never store the
 * first row's key: replacing or removing the image on either would delete the
 * other's file (#489).
 *
 * Never rejects. A legacy absolute `http(s)://` value is outside every space,
 * so it returns null like an object S3 could not copy, and the caller reports
 * both the same way.
 */
export async function copyOwnedObject(
  key: string,
  from: KeySpace,
  to: KeySpace
): Promise<string | null> {
  if (!from.owns(key)) {
    return null;
  }
  const newKey = to.newKey();
  try {
    await getObjectStorage().copy(key, newKey);
    return newKey;
  } catch (e) {
    console.warn(`Failed to copy object ${key}: ${redactQueryError(e)}`);
    // A copy that timed out here may have finished in S3, with nothing to
    // point at it. One that finishes after this delete is an orphan.
    deleteOwnedObjectInBackground(newKey, to);
    return null;
  }
}

/**
 * Deletes an object the row that owns it has stopped pointing at, whether
 * because a new key replaced it or because the row itself is gone.
 *
 * Best effort by design: an object that outlives its row costs storage, while
 * a delete that throws would fail a write that has already committed. So this
 * never rejects. Most callers await it, which `S3_DELETE_TIMEOUT_MS` bounds;
 * `updateProjectAs` starts it through `deleteOwnedObjectInBackground`, so a
 * project save answers without waiting on S3 at all (#621).
 *
 * A key outside the row's own space is left alone, and that guard is the point
 * rather than a detail: `imageUrl` is an ordinary client-writable column, so
 * without it a caller could point their own row at another row's key and have
 * the next save destroy an object they never had access to. Legacy absolute
 * `http(s)://` values fail the same check, which is what the hand-rolled skip
 * at each old call site was for.
 *
 * Not deleting is always the safe direction here: the cost is an orphan, and
 * the cost of the other direction is someone else's image.
 */
export async function deleteOwnedObject(
  key: string | null | undefined,
  space: KeySpace
): Promise<void> {
  if (!(key && space.owns(key))) {
    return;
  }
  try {
    await getObjectStorage().delete(key);
  } catch (e) {
    console.warn(`Failed to delete object ${key}: ${redactQueryError(e)}`);
  }
}

const backgroundDeletes = new Set<Promise<void>>();

/**
 * `deleteOwnedObject`, started and not awaited, for a caller whose response
 * must not wait on S3 once its row has committed (#621).
 */
export function deleteOwnedObjectInBackground(
  key: string | null | undefined,
  space: KeySpace
): void {
  // `deleteOwnedObject` catches its own S3 failure; this catch is for
  // anything that slips past it, since nobody awaits `run` and a rejection
  // here would be unhandled, as `refreshProjectInBackground` guards too.
  const run = deleteOwnedObject(key, space).catch((error: unknown) => {
    console.warn(
      `Background delete of ${key} failed: ${redactQueryError(error)}`
    );
  });
  backgroundDeletes.add(run);
  run.finally(() => backgroundDeletes.delete(run));
}

/**
 * Resolves once every background delete started so far has finished. For
 * tests, which otherwise race the delete: an assertion that an object
 * survived would pass before a wrong delete reached S3.
 */
export async function settleBackgroundDeletes(): Promise<void> {
  while (backgroundDeletes.size > 0) {
    await Promise.allSettled([...backgroundDeletes]);
  }
}

/**
 * Refuses an image key a row is not allowed to point at.
 *
 * The write-path twin of the guard `deleteOwnedObject` already applies, and it
 * exists because that guard only ever protected the OTHER row's object. What
 * the column may CONTAIN was unchecked beyond a length, so any signed-in user
 * could set a project's `imageUrl` to a URL they control and have every viewer
 * of that project, a reviewing staff member above all, fetch it. See #162.
 *
 * Empty is always allowed: clearing the image is an ordinary edit.
 *
 * Callers apply this only when the value CHANGES, which is what keeps rows
 * holding a legacy absolute URL editable. Those predate the upload flow and
 * still render, by design in `getPublicUrl`; this stops new ones, it does not
 * remediate old ones.
 */
export function assertOwnedKey(
  key: string | null | undefined,
  space: KeySpace
): void {
  if (key && !space.owns(key)) {
    throw new Error(INVALID_IMAGE);
  }
}
