import { randomUUID } from "node:crypto";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "#/db";
import {
  programs,
  projectCategories,
  projectEditLog,
  projectPrograms,
  projectStatusHistory,
  projects,
  user,
} from "#/db/schema";
import { requireUser } from "#/lib/_internal/auth-guards";
import type { EmbedFn } from "#/lib/_internal/bedrock-embed";
import type { ResponsesFn } from "#/lib/_internal/bedrock-mantle";
import { diffRowFields } from "#/lib/edit-diff";
import { normalizeEmailAddress } from "#/lib/email-address";
import { assertNoImageKeyOnCreate } from "#/lib/image-upload-policy";
import {
  canDuplicateProject,
  canEditProject,
  canSeeStatusHistory,
  canWritePrivateNotes,
  programLabel,
} from "#/lib/project-visibility";
import type { ActorRole, BatchTarget } from "#/lib/project-workflow";
import {
  assertTransitionAllowed,
  BATCH_TRANSITIONS,
  splitBatchCandidates,
} from "#/lib/project-workflow";
import { isOwedStaffEditEmail } from "#/lib/staff-edit-email";
import type { Viewer } from "#/lib/viewer";
import { assertStaff, isStaff } from "#/lib/viewer";
import type { ProjectStatus } from "#/lib/vocabularies";
import type {
  MentorshipInput,
  ProgramsInput,
  ProjectInput,
  ProposerInput,
  ReferralInput,
  UpdateProjectInput,
} from "../projects";
import type { EmailOptions } from "./email-dispatch";
import {
  recordBatchStatusChangeNotifications,
  recordProjectDuplicatedNotification,
  recordProposerReassignedNotification,
  recordSoftDeleteNotification,
  recordStatusChangeNotifications,
} from "./notify";
import {
  lockCategoriesToLink,
  lockProjectCategories,
} from "./project-category-lock";
import {
  notifyHardDeleteByEmail,
  notifyMentorNamedByEmail,
  notifyProjectDuplicatedByEmail,
  notifyProposerReassignedByEmail,
  notifyTransitionByEmail,
} from "./project-emails";
import { isEmbeddableStatus } from "./project-embeddings";
import type { RefreshDeps } from "./project-refresh";
import {
  categorizeProjectInBackground,
  refreshProjectInBackground,
  refreshProjectsInBackground,
} from "./project-refresh";
import { asksReferral, readProposerStanding } from "./proposer-standing";

export interface AuthUser {
  id: string;
  role?: string | null | undefined;
}

export interface TransitionOptions extends EmailOptions {
  /** The categorizer's model seam, for the run a submission starts (#31). */
  categorize?: ResponsesFn;
  embed?: EmbedFn;
  /**
   * The social summary's model seam, threaded exactly as `embed` is so a test
   * can publish a project without reaching Bedrock. Two seams rather than one
   * because they are two models behind two kill switches.
   */
  summarize?: ResponsesFn;
}

async function loadProjectOr404(id: string) {
  const [row] = await db.select().from(projects).where(eq(projects.id, id));
  if (!row) {
    throw new Error("Project not found");
  }
  return row;
}

/**
 * The account behind a proposer address, or null when there is none.
 *
 * This matched case-sensitively until #249, so staff entering
 * `Sam@oregonstate.edu` for an account stored as `sam@oregonstate.edu`
 * linked nobody and the project was written with a null `proposer_id` and no
 * error. Normalizing the input is what fixes it.
 *
 * The `lower()` on the column is belt and braces on top. Better Auth
 * lowercases `user.email` on every path that creates an account here, so
 * both sides are already lowercase in practice; that is its internals rather
 * than a published contract, and an upgrade changing it would otherwise
 * unlink proposers silently. It costs the index on `user.email`, which is
 * the same trade `claimProjectsForVerifiedUser` documents and takes.
 *
 * Fixing this does not reach the projects the bug already orphaned. Their
 * `proposer_id` is null and no write path revisits them, because
 * `claimProjectsForVerifiedUser` fires once per account at verification and
 * an already-verified account never verifies again (#277).
 */
async function resolveProposerId(
  email: string | null | undefined
): Promise<string | null> {
  const address = normalizeEmailAddress(email);
  if (!address) {
    return null;
  }
  const [match] = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(sql`lower(${user.email})`, address));
  return match?.id ?? null;
}

/**
 * The NDA/IP pair, kept consistent in one place because create and update
 * both write it. `requiresNdaIp` is the source of truth: the form hides the
 * restrictions textarea behind the checkbox, so text surviving an unchecked
 * box would be prose nothing renders, and would break the rule that an empty
 * restrictions field means no agreement is required.
 */
function ndaFields(data: {
  licenseRestrictions?: string | null;
  requiresNdaIp?: boolean;
}): { licenseRestrictions: string | null; requiresNdaIp: boolean } {
  const requiresNdaIp = data.requiresNdaIp ?? false;
  return {
    licenseRestrictions: requiresNdaIp
      ? (data.licenseRestrictions ?? null)
      : null,
    requiresNdaIp,
  };
}

/**
 * The referral pair, kept consistent in one place as `ndaFields` keeps the
 * NDA pair, because the submit and the staff Proposer section both write it.
 * The source is the source of truth: no answer means no detail, so a "Who or
 * where?" line can never outlive the answer it explained.
 */
function referralFields(referral: ReferralInput): {
  referralDetail: string | null;
  referralSource: ReferralInput["source"];
} {
  return {
    referralSource: referral.source,
    referralDetail: referral.source ? referral.detail || null : null,
  };
}

export async function createProjectAs(
  viewer: AuthUser,
  data: ProjectInput
): Promise<{ id: string }> {
  // The creator is the proposer, staff included (#322): a new project always
  // has an owner, and `ProjectInput` has no room for a different one. Staff
  // reassign from the project page through `updateProjectProposerAs`.
  const proposerId = viewer.id;
  // Private notes belong to staff and the proposer jointly. On create the
  // writer is the proposer by construction, so there is nothing to gate here.
  // The update path re-checks per project.
  const allowedNotes = data.notes ?? null;

  assertNoImageKeyOnCreate(data.imageUrl);

  const [created] = await db
    .insert(projects)
    .values({
      title: data.title,
      description: data.description ?? null,
      problemStatement: data.problemStatement ?? null,
      objectives: data.objectives ?? null,
      minQualifications: data.minQualifications ?? null,
      prefQualifications: data.prefQualifications ?? null,
      url: (data.url || null) as string | null,
      contactEmail: (data.contactEmail || null) as string | null,
      contactName: data.contactName ?? null,
      // Always null: `assertNoImageKeyOnCreate` above refuses anything else,
      // and the first key arrives through a second write.
      imageUrl: null,
      ...ndaFields(data),
      isSponsored: data.isSponsored ?? false,
      notes: allowedNotes,
      proposerId,
      proposerEmail: null,
      status: "draft",
      teamsSupported: data.teamsSupported ?? 1,
    })
    .returning();
  return { id: created.id };
}

/**
 * Refuses a duplicate `canDuplicateProject` does not allow. Someone who may
 * see the project's private side was offered the button by a page that has
 * gone stale, so they are told why; anyone else gets the usual refusal.
 */
function assertCanDuplicate(
  project: typeof projects.$inferSelect,
  viewer: AuthUser
): void {
  if (canDuplicateProject(project, viewer)) {
    return;
  }
  throw new Error(
    canSeeStatusHistory(project, viewer)
      ? "Only a published or archived project can be duplicated."
      : "Forbidden"
  );
}

/**
 * The proposer a duplicate starts with: the original's, whoever duplicates.
 * Nobody when that account has been closed, since the row survives closing
 * scrubbed (ADR-0008) and a link to it would own a draft no one can open.
 * `writeDuplicate` already holds this row, unless a reassign or a claim
 * linked the account just before the project was locked.
 */
async function proposerForDuplicate(
  tx: Tx,
  source: { proposerEmail: string | null; proposerId: string | null }
): Promise<{ proposerEmail: string | null; proposerId: string | null }> {
  const { proposerEmail, proposerId } = source;
  if (!proposerId) {
    return { proposerEmail, proposerId };
  }
  const [account] = await tx
    .select({ deletedAt: user.deletedAt })
    .from(user)
    .where(eq(user.id, proposerId))
    .for("key share");
  return !account || account.deletedAt
    ? { proposerEmail: null, proposerId: null }
    : { proposerEmail, proposerId };
}

/** What is settled before the transaction opens. */
interface DuplicateTarget {
  /** The original's image as it was when it was copied. */
  copiedFrom: string | null;
  id: string;
  imageUrl: string | null;
}

/**
 * The rows of a duplicate (#489): the project, its categories, its programs
 * and the proposer's bell row. Copies stored values and does not go through
 * `ProjectInput`, so an imported project over today's length limits copies
 * whole and the form refuses it at the next save, as it would the original.
 *
 * Every column is named rather than spread, so a column added to `projects`
 * starts at its default on a copy until someone decides otherwise;
 * `project-duplicate.integration.test.ts` fails until they do. Notes, the
 * referral answer, the timestamps and everything a model wrote are left to
 * their defaults. No edit log row: a copy's log starts empty, so staff read
 * there what changed since the original.
 *
 * The source row is locked and checked again, its image too, since it was
 * read before the image was copied. Two lock orders meet here. The proposer's
 * account comes before the project, as in `deleteAccountAs`: the other way
 * round, closing an account and duplicating its project deadlock. The project
 * comes before any category, the order `project-category-lock.ts` keeps. A
 * category or program deleted at the same moment is left out rather than
 * failing the copy.
 */
async function writeDuplicate(
  tx: Tx,
  viewer: AuthUser,
  sourceId: string,
  target: DuplicateTarget
): Promise<typeof projects.$inferSelect> {
  await tx
    .select({ id: user.id })
    .from(user)
    .where(
      eq(
        user.id,
        tx
          .select({ id: projects.proposerId })
          .from(projects)
          .where(eq(projects.id, sourceId))
      )
    )
    .for("key share");
  await lockProjectCategories(tx, sourceId);
  const [source] = await tx
    .select()
    .from(projects)
    .where(eq(projects.id, sourceId));
  if (!source) {
    throw new Error("Project not found");
  }
  assertCanDuplicate(source, viewer);
  if ((source.imageUrl || null) !== target.copiedFrom) {
    throw new Error("The project's image just changed. Try again.");
  }

  const [copy] = await tx
    .insert(projects)
    .values({
      id: target.id,
      duplicatedFromId: source.id,
      title: source.title,
      description: source.description,
      problemStatement: source.problemStatement,
      objectives: source.objectives,
      minQualifications: source.minQualifications,
      prefQualifications: source.prefQualifications,
      url: source.url,
      contactEmail: source.contactEmail,
      contactName: source.contactName,
      imageUrl: target.imageUrl,
      requiresNdaIp: source.requiresNdaIp,
      licenseRestrictions: source.licenseRestrictions,
      teamsSupported: source.teamsSupported,
      studentProposed: source.studentProposed,
      ...(await proposerForDuplicate(tx, source)),
      // Agreed for one run, so a new one starts without them.
      isSponsored: false,
      mentorEmail: null,
      acceptingApplicants: true,
      status: "draft",
    })
    .returning();

  const linked = await tx
    .select({ id: projectCategories.categoryId })
    .from(projectCategories)
    .where(eq(projectCategories.projectId, source.id));
  const categoryIds = await lockCategoriesToLink(
    tx,
    linked.map((row) => row.id)
  );
  if (categoryIds.length > 0) {
    await tx
      .insert(projectCategories)
      .values(
        categoryIds.map((categoryId) => ({ projectId: copy.id, categoryId }))
      );
  }

  const placed = await tx
    .select({ id: programs.id })
    .from(programs)
    .where(
      inArray(
        programs.id,
        tx
          .select({ id: projectPrograms.programId })
          .from(projectPrograms)
          .where(eq(projectPrograms.projectId, source.id))
      )
    )
    .orderBy(programs.id)
    .for("key share");
  if (placed.length > 0) {
    await tx
      .insert(projectPrograms)
      .values(placed.map((row) => ({ projectId: copy.id, programId: row.id })));
  }

  await recordProjectDuplicatedNotification(
    tx,
    { id: copy.id, proposerId: copy.proposerId, title: copy.title },
    viewer.id
  );
  return copy;
}

export interface DuplicateResult {
  id: string;
  /** The original has an image and the copy could not be given one. */
  imageFailed: boolean;
}

/**
 * Copies a published or archived project into a new draft, to run it again
 * (#489, ADR-0074). The original is not written to.
 *
 * The image is copied first, outside the transaction, so S3 never holds the
 * source's row lock. A copy S3 could not make leaves the draft without an
 * image and says so; a transaction that fails takes the copied image with it.
 */
export async function duplicateProjectAs(
  viewer: AuthUser,
  data: { id: string },
  opts?: EmailOptions
): Promise<DuplicateResult> {
  const source = await loadProjectOr404(data.id);
  assertCanDuplicate(source, viewer);

  const { copyOwnedObject, deleteOwnedObjectInBackground, projectImageKeys } =
    await import("#/lib/_internal/storage");
  const id = randomUUID();
  const copiedFrom = source.imageUrl || null;
  const imageUrl = copiedFrom
    ? await copyOwnedObject(
        copiedFrom,
        projectImageKeys(source.id),
        projectImageKeys(id)
      )
    : null;

  let copy: typeof projects.$inferSelect;
  try {
    copy = await db.transaction((tx) =>
      writeDuplicate(tx, viewer, source.id, { copiedFrom, id, imageUrl })
    );
  } catch (error) {
    deleteOwnedObjectInBackground(imageUrl, projectImageKeys(id));
    throw error;
  }

  // The skip is staff's, decided from the role as in `performTransitionAs`. A
  // proposer duplicating their own is never emailed anyway.
  if (isStaff(viewer) ? (opts?.sendEmail ?? true) : true) {
    await notifyProjectDuplicatedByEmail(
      {
        actorId: viewer.id,
        copy: {
          id: copy.id,
          proposerEmail: copy.proposerEmail,
          proposerId: copy.proposerId,
          title: copy.title,
        },
      },
      opts?.send
    );
  }
  return { id: copy.id, imageFailed: !!copiedFrom && !imageUrl };
}

export async function duplicateProjectForCurrentUser(data: {
  id: string;
  sendEmail: boolean;
}) {
  const viewer = await requireUser();
  return duplicateProjectAs(
    viewer,
    { id: data.id },
    { sendEmail: data.sendEmail }
  );
}

/**
 * What this edit writes, given who is making it.
 *
 * Every key is `data.x ?? null`, so a caller that omits one clears it: this
 * object is the one statement of which columns an edit touches, and it is not
 * a partial-update facility. The proposer used to be the one three-state
 * exception here; since #322 it has its own writer, `updateProjectProposerAs`,
 * and `UpdateProjectInput` has no key for it, so this cannot reach it.
 */
function buildProjectValues(
  data: UpdateProjectInput,
  existing: Awaited<ReturnType<typeof loadProjectOr404>>,
  viewer: Viewer
): Partial<typeof projects.$inferSelect> {
  // Typed against the table rather than as a loose record, because this object
  // is the only statement of which columns an edit may touch. `diffRowFields`
  // reads its keys, and `.set()` writes them, so a key that is not a column has
  // to be a typecheck failure here rather than a surprise at either end.
  const newValues: Partial<typeof projects.$inferSelect> = {
    title: data.title,
    description: data.description ?? null,
    problemStatement: data.problemStatement ?? null,
    objectives: data.objectives ?? null,
    minQualifications: data.minQualifications ?? null,
    prefQualifications: data.prefQualifications ?? null,
    url: data.url || null,
    contactEmail: data.contactEmail || null,
    contactName: data.contactName ?? null,
    imageUrl: data.imageUrl || null,
    ...ndaFields(data),
    isSponsored: data.isSponsored ?? false,
    teamsSupported: data.teamsSupported ?? 1,
  };
  if (canWritePrivateNotes(existing, viewer)) {
    newValues.notes = data.notes ?? null;
  }
  return newValues;
}

export async function updateProjectAs(
  viewer: AuthUser,
  data: UpdateProjectInput,
  embed?: EmbedFn,
  summarize?: ResponsesFn
): Promise<{ id: string; updated: boolean }> {
  const existing = await loadProjectOr404(data.id);
  if (!canEditProject(existing, viewer)) {
    throw new Error("Forbidden");
  }
  const newValues = buildProjectValues(data, existing, viewer);

  const { changedFields, newDiff, oldDiff } = diffRowFields(
    existing,
    newValues
  );

  if (changedFields.length === 0) {
    return { id: existing.id, updated: false };
  }

  // Only when the value CHANGES, which is the whole reason a row still holding
  // a legacy absolute URL stays editable: saving it back unchanged is not a
  // change, so nothing checks it. See #162.
  if (changedFields.includes("imageUrl")) {
    const { assertOwnedKey, projectImageKeys } = await import(
      "#/lib/_internal/storage"
    );
    assertOwnedKey(newValues.imageUrl, projectImageKeys(existing.id));
  }

  await db.transaction(async (tx) => {
    // The status as this write found it, not as `existing` read it before
    // the transaction: a staff approval landing in between would otherwise
    // leave a live edit to an approved project unflagged.
    const [written] = await tx
      .update(projects)
      .set({ ...newValues, updatedAt: new Date() })
      .where(eq(projects.id, existing.id))
      .returning({ status: projects.status });
    // Hard deleted since the load: roll back rather than log against nothing.
    if (!written) {
      throw new Error("Project not found");
    }
    await tx.insert(projectEditLog).values({
      projectId: existing.id,
      editorId: viewer.id,
      changedFields,
      oldValues: oldDiff,
      newValues: newDiff,
      // A proposer's edit to an approved or published project is live at
      // once and owes the staff inbox an email, which the sweep in
      // `staff-edit-emails.ts` sends once the proposer stops saving (#839).
      // Nothing here waits on it.
      staffEmailDue: isOwedStaffEditEmail(written.status, isStaff(viewer)),
    });
  });

  // After the commit, never inside it: a rollback would otherwise destroy the
  // object the surviving row still points at. This is the only place a key is
  // written at all; create refuses one and writes null, and
  // `hardDeleteProjectAs` drops the last one. Started, not awaited, like the
  // refresh below: the save has committed and must not answer on S3's time
  // (#621). A test reads the result after `settleBackgroundDeletes()`.
  if (changedFields.includes("imageUrl")) {
    const { deleteOwnedObjectInBackground, projectImageKeys } = await import(
      "#/lib/_internal/storage"
    );
    deleteOwnedObjectInBackground(
      existing.imageUrl,
      projectImageKeys(existing.id)
    );
  }

  // Archived counts as well as published, so editing an archived project keeps
  // its vector truthful rather than leaving one computed from text nobody can
  // see any more. `isEmbeddableStatus` is the single spelling of that rule.
  // Started, not awaited: the response says the edit committed, never that
  // the refresh applied (ADR-0053).
  if (isEmbeddableStatus(existing.status)) {
    refreshProjectInBackground(existing.id, { embed, summarize });
  }

  return { id: existing.id, updated: true };
}

/**
 * The staff edit of `proposerEmail` and `proposerId` (#322), and of
 * `studentProposed`, which says who proposed the project and so belongs with
 * the link rather than with mentorship (#336). On an existing project, only a
 * claim, which sets the id, and closing an account, which clears the address,
 * write any of the three besides this.
 *
 * Staff-only, and deliberately not part of `updateProjectAs`: the key is not
 * on `ProjectInput`, so the shared form cannot carry it and a proposer has no
 * endpoint that reassigns their own project. An address links or reassigns;
 * an empty string or null unlinks, leaving an external proposer with no
 * account and no address. `proposerId` is derived from the address here and
 * never taken from the client (ADR-0007). One edit-log row per change, and a
 * save that changes nothing writes none, the same as mentorship.
 *
 * The referral pair (#783) rides the same Save. An absent `referral` leaves
 * both columns as they are, so a staff tab loaded before the proposer
 * answered clears nothing; a present one with a null source clears both.
 * Reassigning the proposer keeps the pair, which then describes a person who
 * is no longer on the project; staff correct it here if it matters.
 */
export async function updateProjectProposerAs(
  viewer: Viewer,
  data: ProposerInput,
  opts?: EmailOptions
): Promise<{ id: string; updated: boolean }> {
  assertStaff(viewer);
  const existing = await loadProjectOr404(data.id);
  const proposerEmail = normalizeEmailAddress(data.proposerEmail);
  const proposerId = proposerEmail
    ? await resolveProposerId(proposerEmail)
    : null;
  const newValues: Partial<typeof projects.$inferSelect> = {
    proposerEmail,
    proposerId,
    studentProposed: data.studentProposed,
    ...(data.referral ? referralFields(data.referral) : {}),
  };
  const { changedFields, newDiff, oldDiff } = diffRowFields(
    existing,
    newValues
  );
  if (changedFields.length === 0) {
    return { id: existing.id, updated: false };
  }
  // Only a new address is news to anyone. Flipping the student-proposed mark
  // on its own, or re-saving the address that is already there, tells the
  // proposer nothing they do not know (#385); an unlink tells nobody, as the
  // notifiers already decide. Same gate as the mentor save.
  const reassigned = changedFields.includes("proposerEmail") && !!proposerEmail;
  // `updated_at` orders the public "Recently updated" listing, so it moves
  // only for a change a visitor can see (#502). Of these columns only
  // `studentProposed` reaches `projectDetailView`; the address, the account
  // link and the referral pair stay on the staff read.
  const visible = changedFields.includes("studentProposed");
  await db.transaction(async (tx) => {
    await tx
      .update(projects)
      .set({ ...newValues, ...(visible ? { updatedAt: new Date() } : {}) })
      .where(eq(projects.id, existing.id));
    await tx.insert(projectEditLog).values({
      projectId: existing.id,
      editorId: viewer.id,
      changedFields,
      oldValues: oldDiff,
      newValues: newDiff,
    });
    // The new proposer's bell. Nothing when the address has no account; the
    // email below covers that one.
    if (reassigned) {
      await recordProposerReassignedNotification(
        tx,
        { id: existing.id, title: existing.title, proposerId },
        viewer.id
      );
    }
  });
  // After the transaction, never inside it; swallows its own errors. The
  // skip is the email's alone: the bell row above is written regardless.
  if (reassigned && (opts?.sendEmail ?? true)) {
    await notifyProposerReassignedByEmail(
      {
        actorId: viewer.id,
        project: {
          id: existing.id,
          proposerEmail,
          proposerId,
          title: existing.title,
        },
      },
      opts?.send
    );
  }
  return { id: existing.id, updated: true };
}

export async function updateProjectProposerForCurrentUser(
  data: ProposerInput & { sendEmail: boolean }
) {
  const viewer = await requireUser();
  const { sendEmail, ...fields } = data;
  return updateProjectProposerAs(viewer, fields, { sendEmail });
}

/**
 * The only writer of `mentorEmail`, which since #402 is the whole of
 * mentorship: no state beside it, so nothing to refuse and nothing for the
 * edit log to name but the address.
 *
 * Staff-only, and deliberately not part of `updateProjectAs`: the key does
 * not exist on `ProjectInput`, so the shared form cannot carry it and a
 * proposer has no endpoint that accepts it. That is what makes "staff edit
 * this" structural rather than a check someone remembers to keep.
 *
 * The address is trimmed and lowercased, like every address column this app
 * writes (#249), and this function is where that costs something: the edit
 * log below records the normalized address rather than what staff typed, and
 * an edit changing only case finds no changed field and returns
 * `updated: false`. Both follow from normalizing on write and were accepted
 * with it. Matching stays case-insensitive at read time regardless, because
 * `mentorNameSql` compares against `user.email`, which is Better Auth's
 * column rather than one of the four this app normalizes.
 *
 * No embedding refresh: none of the columns is part of the embedding source
 * text.
 */
export async function updateProjectMentorshipAs(
  viewer: Viewer,
  data: MentorshipInput,
  opts?: EmailOptions
): Promise<{ id: string; updated: boolean }> {
  assertStaff(viewer);
  const existing = await loadProjectOr404(data.id);
  const mentorEmail = normalizeEmailAddress(data.mentorEmail);
  const newValues: Partial<typeof projects.$inferSelect> = { mentorEmail };
  const { changedFields, newDiff, oldDiff } = diffRowFields(
    existing,
    newValues
  );
  if (changedFields.length === 0) {
    return { id: existing.id, updated: false };
  }
  await db.transaction(async (tx) => {
    // No `updatedAt`: it orders the public "Recently updated" listing, and
    // the mentor stays on the staff read (#402), so no visitor can see this
    // change (#502). The edit log row below is the record that it happened.
    await tx
      .update(projects)
      .set(newValues)
      .where(eq(projects.id, existing.id));
    await tx.insert(projectEditLog).values({
      projectId: existing.id,
      editorId: viewer.id,
      changedFields,
      oldValues: oldDiff,
      newValues: newDiff,
    });
  });
  // Only a new address is news to anyone; clearing one mails nobody. After
  // the transaction, and it swallows its own errors.
  if (newValues.mentorEmail && (opts?.sendEmail ?? true)) {
    await notifyMentorNamedByEmail(
      {
        mentorEmail: newValues.mentorEmail,
        project: { id: existing.id, title: existing.title },
      },
      opts?.send
    );
  }
  return { id: existing.id, updated: true };
}

export async function updateProjectMentorshipForCurrentUser(
  data: MentorshipInput & { sendEmail: boolean }
) {
  const viewer = await requireUser();
  const { sendEmail, ...fields } = data;
  return updateProjectMentorshipAs(viewer, fields, { sendEmail });
}

/**
 * The programs a project runs in, in `course_id` order, as the edit log
 * stores them and the panel reads them back. Labels rather than ids, so a
 * row still reads as course names after a program is deleted.
 */
async function programLabelsFor(
  tx: Pick<typeof db, "select">,
  programIds: string[]
): Promise<string[]> {
  if (programIds.length === 0) {
    return [];
  }
  const rows = await tx
    .select({ courseId: programs.courseId, courseName: programs.courseName })
    .from(programs)
    .where(inArray(programs.id, programIds))
    .orderBy(asc(programs.courseId));
  return rows.map(programLabel);
}

/**
 * The only writer of `project_programs` (#450, #462), and staff only, beside
 * a duplicate, which starts with the programs staff gave its original (#489).
 * Placing a project in a program is a staff judgement about how the course
 * runs, not a fact the proposer reports, which is the same line #322 drew
 * for the proposer and the categories; ADR-0026 records the trade and
 * ADR-0028 records the move to a set.
 *
 * Not part of `updateProjectAs`: the key never entered `ProjectInput`, so
 * the shared form cannot carry it and a proposer has no endpoint that moves
 * their own project. A project made from the form arrives with no rows here
 * at all, and the panel is where it gets placed.
 *
 * Delete then insert inside the transaction, the shape
 * `setProjectCategoriesAs` uses. Unlike that one this keeps its edit-log
 * row, which has to be hand rolled: `diffRowFields` reads columns off a row
 * and there is no column left to read.
 *
 * Compared as a set, not as two arrays. Checkbox order is whatever order
 * staff clicked in, and an array comparison would write a row claiming a
 * change every time somebody reordered nothing. The incoming ids are
 * deduped for the same reason the composite primary key exists.
 *
 * Carries `accepting_applicants` too since #491, because the Programs and
 * teams section saves both with one button and three Save buttons in one
 * section would be worse than the navigation that change removed. The two
 * halves are checked and logged separately: either one moving is a save, and
 * the log gets a row per changed field so `acceptingApplicants` reads there
 * the way it did when the proposer's form wrote it.
 *
 * No embedding refresh, for the reason the proposer and mentor writers skip
 * one: the program is not part of the embedded text. It left
 * `buildProjectEmbeddingSource` in #463 (ADR-0025), which embeds a project's
 * prose and not its categories or programs.
 *
 * The scope assessment needs no call either, for a different reason: its
 * source hash covers each program's `term_count` and `getScopeAssessmentAs`
 * recomputes that hash on read, so a move already reports the stored verdict
 * as stale.
 */
export async function updateProjectProgramsAs(
  viewer: Viewer,
  data: ProgramsInput
): Promise<{ id: string; updated: boolean }> {
  assertStaff(viewer);
  const existing = await loadProjectOr404(data.id);
  const wanted = [...new Set(data.programIds)];
  const saved = await db
    .select({ programId: projectPrograms.programId })
    .from(projectPrograms)
    .where(eq(projectPrograms.projectId, existing.id));
  const savedIds = saved.map((r) => r.programId);
  // Both sides are already free of repeats, the saved one by the composite
  // primary key and the wanted one by the dedupe above, so equal sizes plus
  // containment is set equality.
  const savedSet = new Set(savedIds);
  const programsMoved = !(
    savedSet.size === wanted.length && wanted.every((id) => savedSet.has(id))
  );
  // The plain columns this section owns, as data rather than as one branch
  // each: #491 added the first and #468 the second, and a third would have
  // meant a third copy of the same diff, write and log. Each entry is one
  // field's name, its stored value and the incoming one.
  const columns = [
    {
      name: "acceptingApplicants" as const,
      old: existing.acceptingApplicants,
      next: data.acceptingApplicants,
    },
    {
      name: "teamsSupported" as const,
      old: existing.teamsSupported,
      next: data.teamsSupported,
    },
  ];
  const columnsMoved = columns.filter((c) => c.old !== c.next);
  // Every field, or a save touching only one of them would report
  // `updated: false` and write nothing while the section's one Save said it
  // had saved (#491).
  if (!(programsMoved || columnsMoved.length > 0)) {
    return { id: existing.id, updated: false };
  }
  await db.transaction(async (tx) => {
    // The row first and its log rows after, the order every writer in this
    // file uses. The placement itself leaves the project row alone, but the
    // listing orders on `updated_at` and staff expect a move to surface the
    // project, which is what the single-column writer did; the columns above
    // land in the same statement. The old values the log rows below record
    // come from `existing`, read before the transaction, so this cannot
    // overwrite them.
    await tx
      .update(projects)
      .set({
        acceptingApplicants: data.acceptingApplicants,
        teamsSupported: data.teamsSupported,
        updatedAt: new Date(),
      })
      .where(eq(projects.id, existing.id));
    if (programsMoved) {
      // Inside the transaction, so a program deleted between the read and the
      // insert cannot leave the logged labels one short of the rows written.
      const [oldLabels, newLabels] = await Promise.all([
        programLabelsFor(tx, savedIds),
        programLabelsFor(tx, wanted),
      ]);
      await tx
        .delete(projectPrograms)
        .where(eq(projectPrograms.projectId, existing.id));
      if (wanted.length > 0) {
        await tx.insert(projectPrograms).values(
          wanted.map((programId) => ({
            projectId: existing.id,
            programId,
          }))
        );
      }
      // The staff panel renders these two columns when a row is opened
      // (#839), which is why they are labels and why they are ordered: an
      // unordered array would differ on nothing and make two identical sets
      // look like a change.
      await tx.insert(projectEditLog).values({
        projectId: existing.id,
        editorId: viewer.id,
        changedFields: ["programs"],
        oldValues: { programs: oldLabels },
        newValues: { programs: newLabels },
      });
    }
    // A row each, rather than one row naming every column that moved, which
    // is where a form save through `diffRowFields` would have put them. These
    // move for unrelated reasons and read better apart, and the names are the
    // ones the tests and the diff renderer already know.
    for (const column of columnsMoved) {
      await tx.insert(projectEditLog).values({
        projectId: existing.id,
        editorId: viewer.id,
        changedFields: [column.name],
        oldValues: { [column.name]: column.old },
        newValues: { [column.name]: column.next },
      });
    }
  });
  return { id: existing.id, updated: true };
}

export async function updateProjectProgramsForCurrentUser(data: ProgramsInput) {
  return updateProjectProgramsAs(await requireUser(), data);
}

function assertChangesRequestedHasComment(
  target: ProjectStatus,
  comment: string | null
): void {
  if (target === "changes_requested" && !comment?.trim()) {
    throw new Error(
      "A comment describing the requested changes is required so the proposer knows what to change."
    );
  }
}

/**
 * Staff sending a submission back to draft owe the proposer a reason, the
 * same as changes requested: the proposer is emailed, and a message that
 * says only "returned to draft" tells them nothing. Role-gated here rather
 * than in `commitTransition` because the owner reaches the same target by
 * withdrawing, and nobody owes themselves an explanation. `forceTransitionAs`
 * skips it on purpose: it is the escape hatch, and the email it sends
 * tolerates a missing comment.
 */
function assertStaffReturnToDraftHasComment(
  target: ProjectStatus,
  comment: string | null
): void {
  if (target === "draft" && !comment?.trim()) {
    throw new Error(
      "A comment explaining why the project was returned to draft is required so the proposer knows what to change."
    );
  }
}

/**
 * What a transition answers. `refreshStartedAt` is when it started the
 * background refresh of the embedding and social summary, or null when it
 * started none, so the staff panel can wait for the summary without a client
 * copy of `isEmbeddableStatus` (#616). Server time, because the panel
 * compares it with the attempt times this server records.
 */
export interface TransitionResult {
  id: string;
  refreshStartedAt: Date | null;
  status: ProjectStatus;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * A submit's extra (#783): how the proposer heard about EECS Capstone. Only
 * `performTransitionAs` passes one down, and only for an owner who is not
 * staff, so the force path cannot carry it by type.
 */
interface CommitOptions extends TransitionOptions {
  referral?: ReferralInput;
}

/**
 * The two rows a transition writes inside its caller's transaction: the
 * status with its timestamps, and the history row. Shared by the single path
 * and the batch, so both write the same columns (#889). Notifications stay
 * with each caller, since a batch writes one per proposer rather than one
 * per project.
 */
async function writeTransition(
  tx: Tx,
  actorId: string,
  project: Pick<typeof projects.$inferSelect, "id" | "publishedAt" | "status">,
  target: ProjectStatus,
  comment: string | null
): Promise<void> {
  const updates: Partial<typeof projects.$inferInsert> = {
    status: target,
    updatedAt: new Date(),
  };
  if (target === "published" && !project.publishedAt) {
    updates.publishedAt = new Date();
  }
  if (target === "archived") {
    updates.archivedAt = new Date();
  }
  await tx.update(projects).set(updates).where(eq(projects.id, project.id));

  await tx.insert(projectStatusHistory).values({
    projectId: project.id,
    oldStatus: project.status,
    newStatus: target,
    changedBy: actorId,
    comment,
    // The time of the write, not the column's `now()`, which is when the
    // transaction began: one that began first but waited on a row lock would
    // otherwise sort its row before the move it followed.
    createdAt: sql`clock_timestamp()`,
  });
}

/**
 * Everything a status transition does once someone is allowed to make it.
 *
 * The two public transitions differ only in who may act and which targets are
 * reachable. Both gates sit above this and neither is repeated here.
 *
 * The ordering below is why this is a function rather than a comment:
 * notifications belong to the transaction, and the two remote calls must not
 * be in it.
 *
 * Takes `actorId` rather than a viewer on purpose. The caller's
 * `assertAllowed` settles authorization, so there is no role left for this
 * to consult.
 *
 * The row is read once, locked (`FOR UPDATE`) inside the transaction, and
 * `assertAllowed` runs on that locked row rather than on a read made before
 * it. Two transitions of one project, or one racing a batch, therefore queue
 * on the row: the second sees the first's committed status and is refused
 * when the workflow no longer allows its move, instead of writing over it
 * with a history row naming a status the project had already left.
 */
async function commitTransition(
  actorId: string,
  id: string,
  target: ProjectStatus,
  comment: string | null,
  assertAllowed: (project: typeof projects.$inferSelect) => void,
  opts?: CommitOptions
): Promise<TransitionResult> {
  const project = await db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(projects)
      .where(eq(projects.id, id))
      .for("update");
    if (!locked) {
      throw new Error("Project not found");
    }
    assertAllowed(locked);
    assertChangesRequestedHasComment(target, comment);

    // Rechecked here rather than trusted from the page: on the locked row,
    // and before `writeTransition` adds the history row that would make
    // "ever submitted" true and refuse every answer. Someone the dialog
    // should not have asked, or a second tab answering after the first
    // submit, is ignored and still submits, as a stray `sendEmail` is. No
    // answer writes nothing, so a pair staff filled in on the draft stays.
    const answered =
      target === "submitted" &&
      opts?.referral?.source &&
      asksReferral(await readProposerStanding(tx, locked))
        ? referralFields(opts.referral)
        : null;
    if (answered) {
      await tx.update(projects).set(answered).where(eq(projects.id, locked.id));
    }

    await writeTransition(tx, actorId, locked, target, comment);

    await recordStatusChangeNotifications(
      tx,
      { id: locked.id, title: locked.title, proposerId: locked.proposerId },
      target,
      actorId,
      comment
    );
    // The row as this transaction left it, for the email: the staff inbox
    // reads the answer that was just written.
    return { ...locked, ...answered };
  });

  // After the transaction, never inside it: a Bedrock call must not hold a
  // database transaction open, and its failure must not roll back the publish.
  // Started, not awaited, so the publish answers before the model does
  // (ADR-0053).
  //
  // Inside the transaction this would not even fail loudly.
  // refreshProjectEmbedding re-reads the row and returns "skipped" unless the
  // status it finds is one `isEmbeddableStatus` names, so getting the order
  // wrong gives you a project that publishes and never embeds.
  //
  // Archiving lands here too, and costs nothing: the hash still matches the
  // text, so the refresh returns "unchanged" and the vector the project had
  // while published stays put. The one case it does work is a project that
  // failed to embed at publish time, which archiving now retries.
  const refreshStartedAt = isEmbeddableStatus(target) ? new Date() : null;
  if (refreshStartedAt) {
    refreshProjectInBackground(project.id, {
      embed: opts?.embed,
      summarize: opts?.summarize,
    });
  }

  // A submission starts the categorizer, for the same reasons and in the same
  // place: after the commit, started and not awaited (#31). It writes only to
  // a project that still carries no categories, so a resubmission after
  // changes requested does nothing unless staff cleared them. Safe on a
  // submitted project because the public listing shows published ones only.
  if (target === "submitted") {
    categorizeProjectInBackground(project.id, opts?.categorize);
  }

  // Same reasoning, and it matters more here: a failed email must not undo an
  // approval. notifyTransitionByEmail swallows its own errors.
  await notifyTransitionByEmail(
    {
      actorId,
      comment,
      project: {
        description: project.description,
        id: project.id,
        proposerEmail: project.proposerEmail,
        proposerId: project.proposerId,
        referralDetail: project.referralDetail,
        referralSource: project.referralSource,
        title: project.title,
      },
      sendEmail: opts?.sendEmail ?? true,
      target,
    },
    opts?.send
  );

  return { id: project.id, status: target, refreshStartedAt };
}

export async function performTransitionAs(
  viewer: AuthUser,
  id: string,
  target: ProjectStatus,
  comment?: string,
  opts?: CommitOptions
): Promise<TransitionResult> {
  const role: ActorRole = isStaff(viewer) ? "staff" : "owner";
  // Skipping the mail is a staff affordance, so the decision is made here from
  // the role rather than read off the request. `sendEmail` cannot be gated by
  // the schema instead: five owner-reachable endpoints carry it (the three
  // transition ones, the comment and the hard delete), and one of them is
  // `performTransition`, which takes its target status from the wire and so
  // serves staff and owners through the same validator. Without this a
  // proposer could submit and suppress the notice to EMAIL_STAFF_INBOX, which
  // is the only push telling staff a project arrived.
  //
  // Ignored rather than rejected: an unexpected `false` is a client bug or a
  // probe, and neither should fail a student's submission.
  return await commitTransition(
    viewer.id,
    id,
    target,
    comment ?? null,
    (project) => {
      if (role === "owner" && project.proposerId !== viewer.id) {
        throw new Error("Forbidden");
      }
      assertTransitionAllowed(project.status as ProjectStatus, target, role);
      if (role === "staff") {
        assertStaffReturnToDraftHasComment(target, comment ?? null);
      }
    },
    {
      ...opts,
      sendEmail: role === "staff" ? (opts?.sendEmail ?? true) : true,
      // The proposer's own answer, never staff's: staff fill the pair in
      // from the Proposer section instead (#783).
      referral: role === "owner" ? opts?.referral : undefined,
    }
  );
}

export async function softDeleteProjectAs(
  viewer: AuthUser,
  id: string
): Promise<{ id: string }> {
  assertStaff(viewer);
  const project = await loadProjectOr404(id);
  if (project.status === "draft") {
    throw new Error("Cannot soft-delete a draft; hard-delete instead.");
  }
  if (project.deletedAt) {
    throw new Error("Already soft-deleted.");
  }
  await db.transaction(async (tx) => {
    await tx
      .update(projects)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(projects.id, id));
    await recordSoftDeleteNotification(
      tx,
      { id: project.id, title: project.title, proposerId: project.proposerId },
      "soft-deleted",
      viewer.id
    );
  });
  return { id };
}

export async function restoreProjectAs(
  viewer: AuthUser,
  id: string,
  deps?: RefreshDeps
): Promise<{ id: string; refreshStartedAt: Date | null }> {
  assertStaff(viewer);
  const project = await loadProjectOr404(id);
  if (!project.deletedAt) {
    throw new Error("Not soft-deleted.");
  }
  await db.transaction(async (tx) => {
    await tx
      .update(projects)
      .set({ deletedAt: null, updatedAt: new Date() })
      .where(eq(projects.id, id));
    await recordSoftDeleteNotification(
      tx,
      { id: project.id, title: project.title, proposerId: project.proposerId },
      "restored",
      viewer.id
    );
  });
  // Every refresh started while the row was deleted skipped it, so an edit in
  // that window, or one racing the delete, left nothing current (ADR-0053).
  // Ungated, because a transition racing the restore makes the status read
  // above stale; the refresh checks the status itself, and usually finds both
  // hashes current. The row's own id, not the input's, keys the queue.
  const refreshStartedAt = new Date();
  refreshProjectInBackground(project.id, deps);
  // The panel's hint, as `TransitionResult` has it, read from the same
  // possibly stale status: a restore to a status the refresh skips should not
  // show a summary on its way. A racing transition can make it wrong either
  // way. Said wrongly, the panel's first poll reads `refreshable` and stops;
  // left unsaid, the summary lands under an unlocked box, where Save's
  // compare-and-swap (#583) covers anything typed.
  return {
    id,
    refreshStartedAt: isEmbeddableStatus(project.status)
      ? refreshStartedAt
      : null,
  };
}

export async function hardDeleteProjectAs(
  viewer: AuthUser,
  id: string,
  opts?: EmailOptions
): Promise<{ id: string }> {
  const project = await loadProjectOr404(id);
  if (project.status !== "draft") {
    throw new Error("Hard delete only allowed on drafts.");
  }
  const isOwner = project.proposerId === viewer.id;
  if (!(isOwner || isStaff(viewer))) {
    throw new Error("Forbidden");
  }
  await db.delete(projects).where(eq(projects.id, id));
  // The row is gone, so nothing will ever reference the object again. Soft
  // delete is deliberately not here: it keeps the row, so it keeps the image,
  // exactly as a retired inventory item does. See #159.
  if (project.imageUrl) {
    const { deleteOwnedObject, projectImageKeys } = await import(
      "#/lib/_internal/storage"
    );
    await deleteOwnedObject(project.imageUrl, projectImageKeys(id));
  }
  // The proposer's in-app row would link to a page that now 404s, so the
  // only channel left is email. Sent last, and it swallows its own errors.
  // The skip is staff's, decided from the role as in `performTransitionAs`;
  // an owner deleting their own draft is never emailed anyway.
  if (isStaff(viewer) ? (opts?.sendEmail ?? true) : true) {
    await notifyHardDeleteByEmail(
      {
        actorId: viewer.id,
        project: {
          id: project.id,
          proposerEmail: project.proposerEmail,
          proposerId: project.proposerId,
          title: project.title,
        },
      },
      opts?.send
    );
  }
  return { id };
}

export async function forceTransitionAs(
  viewer: AuthUser,
  id: string,
  target: ProjectStatus,
  comment?: string,
  opts?: TransitionOptions
): Promise<TransitionResult> {
  assertStaff(viewer);
  return await commitTransition(
    viewer.id,
    id,
    target,
    comment ?? null,
    (project) => {
      if (project.status === target) {
        throw new Error("Project is already in that status.");
      }
    },
    opts
  );
}

/** The past tense a batch refusal names its target by. */
const BATCH_VERB: Record<BatchTarget, string> = {
  archived: "archived",
  published: "published",
};

/**
 * Archives or publishes every named project, or none of them (#889).
 *
 * The ids are the rows the admin list's dialog showed as eligible, which is
 * what staff confirmed. Each row is locked (`FOR UPDATE`) in ascending id
 * order inside one transaction and checked under that lock, so two staff
 * confirming overlapping batches wait on each other: the second reads the
 * first's committed status and is refused, rather than both passing a read
 * made before either wrote. A project that has left the source status, been
 * soft-deleted or gone since the page loaded refuses the whole batch and is
 * named, the rule `approveRequestLinesAs` follows (#799). Every one is named
 * at once, not the first, so a reload shows staff the whole difference.
 *
 * Each project gets the status update and history row a single transition
 * writes; the bell gets one row per proposer, written once after the loop.
 * Neither target emails anyone (PRD section 13), so nothing is sent. The
 * refreshes a single transition starts run after the commit under
 * `BATCH_REFRESH_CONCURRENCY` (ADR-0070).
 */
export async function batchTransitionAs(
  viewer: Viewer,
  ids: readonly string[],
  target: BatchTarget,
  comment: string | null,
  deps?: RefreshDeps
): Promise<{ ids: string[]; status: BatchTarget }> {
  assertStaff(viewer);
  if (!Object.hasOwn(BATCH_TRANSITIONS, target)) {
    throw new Error(`Batch transition to ${target} not allowed`);
  }
  // Lowercased before the dedupe: the schema accepts either case, and two
  // spellings of one id would otherwise lock and write it twice.
  const sorted = [...new Set(ids.map((id) => id.toLowerCase()))].sort();
  if (sorted.length === 0) {
    throw new Error("No projects to change");
  }
  const trimmed = comment?.trim() || null;

  const moved = await db.transaction(async (tx) => {
    // One statement, so the lock order is the ORDER BY: Postgres sorts before
    // it locks, and `uuid` sorts as its lowercase text does.
    const locked = await tx
      .select({
        deletedAt: projects.deletedAt,
        id: projects.id,
        proposerId: projects.proposerId,
        publishedAt: projects.publishedAt,
        status: projects.status,
        title: projects.title,
      })
      .from(projects)
      .where(inArray(projects.id, sorted))
      .orderBy(asc(projects.id))
      .for("update");
    const { eligible, otherStatus, softDeleted } = splitBatchCandidates(
      locked,
      target
    );
    const missing = sorted.length - locked.length;
    if (eligible.length !== sorted.length) {
      const stale = [...otherStatus, ...softDeleted].map((row) => row.title);
      if (missing > 0) {
        stale.push(
          missing === 1
            ? "1 project that no longer exists"
            : `${missing} projects that no longer exist`
        );
      }
      throw new Error(
        `Nothing was ${BATCH_VERB[target]}. These changed since the list loaded: ${stale.join(", ")}.`
      );
    }
    for (const row of eligible) {
      await writeTransition(tx, viewer.id, row, target, trimmed);
    }
    await recordBatchStatusChangeNotifications(
      tx,
      eligible,
      target,
      viewer.id,
      trimmed
    );
    return eligible.map((row) => row.id);
  });

  // After the commit, never inside it, and behind the same gate as
  // `commitTransition`, so the two paths cannot drift if a target is added.
  if (isEmbeddableStatus(target)) {
    refreshProjectsInBackground(moved, deps);
  }
  return { ids: moved, status: target };
}

export async function batchTransitionForCurrentUser(data: {
  comment?: string;
  ids: string[];
  target: BatchTarget;
}) {
  const viewer = await requireUser();
  return batchTransitionAs(viewer, data.ids, data.target, data.comment ?? null);
}

// Convenience wrappers that resolve the current user from the request
// and delegate to the *As helpers. These are what the createServerFn
// handlers in src/server/projects.ts call.

export async function createProjectForCurrentUser(data: ProjectInput) {
  const viewer = await requireUser();
  return createProjectAs(viewer, data);
}

export async function updateProjectForCurrentUser(data: UpdateProjectInput) {
  const viewer = await requireUser();
  return updateProjectAs(viewer, data);
}

export async function performTransitionForCurrentUser(
  id: string,
  target: ProjectStatus,
  comment?: string,
  sendEmail?: boolean,
  referral?: ReferralInput
) {
  const viewer = await requireUser();
  return performTransitionAs(viewer, id, target, comment, {
    referral,
    sendEmail,
  });
}

export async function forceTransitionForCurrentUser(
  id: string,
  target: ProjectStatus,
  comment?: string,
  sendEmail?: boolean
) {
  const viewer = await requireUser();
  return forceTransitionAs(viewer, id, target, comment, { sendEmail });
}

export async function softDeleteProjectForCurrentUser(id: string) {
  const viewer = await requireUser();
  return softDeleteProjectAs(viewer, id);
}

export async function restoreProjectForCurrentUser(id: string) {
  const viewer = await requireUser();
  return restoreProjectAs(viewer, id);
}

export async function hardDeleteProjectForCurrentUser(
  id: string,
  sendEmail: boolean
) {
  const viewer = await requireUser();
  return hardDeleteProjectAs(viewer, id, { sendEmail });
}
