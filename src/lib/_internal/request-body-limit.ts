/**
 * The most bytes any request body may carry, the same for every route.
 *
 * Start reads a server function's whole body, into FormData or JSON, before
 * the function runs, so the function's own size and role checks come too late
 * to bound memory: without this, a signed-out client could POST a body of any
 * size to any server function id and the task would buffer all of it.
 *
 * Sized from the largest legitimate body, a rubric test review: a PDF of up to
 * 10 MB, a rubric of up to 256 KB and the first pass's scores, 40 comments of
 * at most 2,000 characters. An image upload stays under `MAX_IMAGE_BYTES`.
 */
export const MAX_REQUEST_BODY_BYTES = 12 * 1024 * 1024;

const MAX_MB = MAX_REQUEST_BODY_BYTES / 1024 / 1024;

/**
 * The refusal's text. A server function's caller throws the text of a failed
 * response as its error, so this is the sentence a person would see.
 */
export const BODY_TOO_LARGE = `This request is over ${MAX_MB} MB, the most the site accepts.`;

type FetchHandler<Rest extends unknown[]> = (
  request: Request,
  ...rest: Rest
) => Promise<Response>;

/**
 * Wraps the server entry's `fetch` so no body over `maxBytes` reaches a parser.
 *
 * A declared `Content-Length` over the cap is refused with a 413, unread. A
 * request that declares one under the cap goes on untouched, because Node's
 * HTTP parser ends the body at the declared length. One without it (a chunked
 * body) goes on rebuilt over a stream that counts bytes as they arrive and
 * errors past the cap, so whichever parser reads it fails with a 413.
 */
export function withBodyLimit<Rest extends unknown[]>(
  handler: FetchHandler<Rest>,
  maxBytes = MAX_REQUEST_BODY_BYTES
): FetchHandler<Rest> {
  return (request, ...rest) => {
    if (!request.body) {
      return handler(request, ...rest);
    }
    const declared = request.headers.get("content-length");
    if (declared !== null) {
      return Number(declared) > maxBytes
        ? Promise.resolve(tooLarge())
        : handler(request, ...rest);
    }
    // Node refuses a stream body without `duplex`, which the DOM types lack.
    const init: RequestInit & { duplex: "half" } = {
      body: countBytes(request.body, maxBytes),
      duplex: "half",
      headers: request.headers,
      method: request.method,
      signal: request.signal,
    };
    return handler(new Request(request.url, init), ...rest);
  };
}

function tooLarge(): Response {
  return new Response(BODY_TOO_LARGE, {
    headers: { "content-type": "text/plain; charset=utf-8" },
    status: 413,
  });
}

/**
 * `status` is what Start reads to answer a failed server function with 413
 * rather than 500, and the message is what its caller rethrows.
 */
function bodyTooLargeError(): Error {
  return Object.assign(new Error(BODY_TOO_LARGE), { status: 413 });
}

function countBytes(
  body: ReadableStream<Uint8Array>,
  maxBytes: number
): ReadableStream<Uint8Array> {
  let size = 0;
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.byteLength;
        if (size > maxBytes) {
          controller.error(bodyTooLargeError());
          return;
        }
        controller.enqueue(chunk);
      },
    })
  );
}
