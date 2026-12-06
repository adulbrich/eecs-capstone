import { describe, expect, it, vi } from "vitest";
import {
  BODY_TOO_LARGE,
  MAX_REQUEST_BODY_BYTES,
  withBodyLimit,
} from "#/lib/_internal/request-body-limit";
import { MAX_IMAGE_BYTES } from "#/lib/image-upload-policy";

const ENDPOINT = "http://localhost/_serverFn/abc";
const CAP = 1024;

function form(fileBytes: number): FormData {
  const data = new FormData();
  data.set("note", "hello");
  data.set("file", new Blob([new Uint8Array(fileBytes)]), "file.bin");
  return data;
}

/**
 * A multipart POST with no `Content-Length`, as a chunked upload arrives,
 * streamed 256 bytes at a time from an encoded form. `cancelled` reports
 * whether the reader stopped the source early, as a socket would be.
 */
async function chunked(
  fileBytes: number,
  headers: Record<string, string> = {}
) {
  const encoded = new Request(ENDPOINT, {
    body: form(fileBytes),
    method: "POST",
  });
  const contentType = encoded.headers.get("content-type") ?? "";
  const bytes = new Uint8Array(await encoded.arrayBuffer());
  const source = { cancelled: false, sent: 0 };
  const body = new ReadableStream<Uint8Array>({
    cancel() {
      source.cancelled = true;
    },
    pull(controller) {
      if (source.sent >= bytes.length) {
        controller.close();
        return;
      }
      controller.enqueue(bytes.slice(source.sent, source.sent + 256));
      source.sent += 256;
    },
  });
  const init: RequestInit & { duplex: "half" } = {
    body,
    duplex: "half",
    headers: { ...headers, "content-type": contentType },
    method: "POST",
  };
  return { request: new Request(ENDPOINT, init), source, total: bytes.length };
}

/** A fake Start: it parses the body the way a FormData server function does. */
function parsingHandler() {
  return vi.fn(async (request: Request) => {
    const data = await request.formData();
    return Response.json({ keys: [...data.keys()] });
  });
}

describe("withBodyLimit", () => {
  it("refuses a declared length over the cap with 413, before the handler runs", async () => {
    const handler = parsingHandler();
    const request = new Request(ENDPOINT, {
      body: form(10),
      headers: { "content-length": String(CAP + 1) },
      method: "POST",
    });

    const response = await withBodyLimit(handler, CAP)(request);

    expect(response.status).toBe(413);
    expect(await response.text()).toBe(BODY_TOO_LARGE);
    expect(handler).not.toHaveBeenCalled();
    expect(request.bodyUsed).toBe(false);
  });

  it("passes a declared length under the cap on as the same request", async () => {
    const handler = vi.fn(async (_request: Request) => new Response("ok"));
    const request = new Request(ENDPOINT, {
      body: "{}",
      headers: { "content-length": "2" },
      method: "POST",
    });

    await withBodyLimit(handler, CAP)(request);

    expect(handler.mock.calls[0]?.[0]).toBe(request);
  });

  it("passes a request without a body on as the same request", async () => {
    const handler = vi.fn(async (_request: Request) => new Response("ok"));
    const request = new Request(ENDPOINT);

    await withBodyLimit(handler, CAP)(request);

    expect(handler.mock.calls[0]?.[0]).toBe(request);
  });

  it("parses a chunked multipart body under the cap", async () => {
    const { request } = await chunked(100);

    const response = await withBodyLimit(parsingHandler(), CAP)(request);

    expect(await response.json()).toEqual({ keys: ["note", "file"] });
  });

  it("answers a chunked body over the cap with 413, and stops reading", async () => {
    const { request, source, total } = await chunked(CAP * 8);

    const response = await withBodyLimit(parsingHandler(), CAP)(request);

    expect(response.status).toBe(413);
    expect(await response.text()).toBe(BODY_TOO_LARGE);
    expect(source.cancelled).toBe(true);
    expect(source.sent).toBeLessThan(total);
  });

  // The auth route logs a failed request and answers 500, which the app 5XX
  // alarm counts; an oversized body must not be a way to set it off.
  it("answers 413 when the route turns the overrun into a 500", async () => {
    const { request } = await chunked(CAP * 8);
    const handler = vi.fn(async (incoming: Request) => {
      try {
        await incoming.formData();
        return new Response("ok");
      } catch {
        return new Response("failed", { status: 500 });
      }
    });

    const response = await withBodyLimit(handler, CAP)(request);

    expect(response.status).toBe(413);
  });

  it("rethrows a route's own error when the body stayed under the cap", async () => {
    const { request } = await chunked(100);
    const handler = vi.fn(async (incoming: Request) => {
      await incoming.formData();
      throw new Error("database down");
    });

    await expect(withBodyLimit(handler, CAP)(request)).rejects.toThrow(
      "database down"
    );
  });

  it("counts a body whose Content-Length is not a number", async () => {
    const { request } = await chunked(CAP * 8, { "content-length": "1, 1" });

    const response = await withBodyLimit(parsingHandler(), CAP)(request);

    expect(response.status).toBe(413);
  });

  it("hands on the other arguments unchanged", async () => {
    const handler = vi.fn(
      async (_request: Request, options: { tag: string }) =>
        new Response(options.tag)
    );

    const response = await withBodyLimit(handler, CAP)(new Request(ENDPOINT), {
      tag: "kept",
    });

    expect(await response.text()).toBe("kept");
  });
});

describe("MAX_REQUEST_BODY_BYTES", () => {
  // Multipart framing and an upload's other fields are a few KB; a megabyte
  // of margin keeps the cap clear of the image check.
  it("leaves room for the largest image an upload accepts", () => {
    expect(MAX_REQUEST_BODY_BYTES).toBeGreaterThanOrEqual(
      MAX_IMAGE_BYTES + 1024 * 1024
    );
  });
});
