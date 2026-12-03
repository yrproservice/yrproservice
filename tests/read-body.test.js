import test from "node:test";
import assert from "node:assert/strict";
import { readBodyWithinLimit, readBytesWithinLimit } from "../functions/_utils/read-body.js";

test("bounded reader preserves UTF-8 characters split across streamed chunks", async () => {
  const encoded = new TextEncoder().encode('{"value":"😀"}');
  const emojiStart = encoded.indexOf(0xf0);
  const chunks = [encoded.slice(0, emojiStart + 2), encoded.slice(emojiStart + 2)];
  const request = new Request("https://example.test", {
    method: "POST",
    body: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }),
    duplex: "half",
  });
  assert.equal(await readBodyWithinLimit(request, encoded.byteLength), '{"value":"😀"}');
});

test("bounded reader cancels a streamed body as soon as its byte limit is exceeded", async () => {
  let cancelled = false;
  const request = new Request("https://example.test", {
    method: "POST",
    body: new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(8)); },
      cancel() { cancelled = true; },
    }),
    duplex: "half",
  });
  assert.equal(await readBodyWithinLimit(request, 7), null);
  assert.equal(cancelled, true);
});

test("bounded reader rejects an oversized Content-Length before reading the body", async () => {
  let pulled = false;
  const request = new Request("https://example.test", {
    method: "POST",
    headers: { "Content-Length": "100" },
    body: new ReadableStream({
      pull(controller) { pulled = true; controller.enqueue(new Uint8Array([1])); },
    }),
    duplex: "half",
  });
  assert.equal(await readBodyWithinLimit(request, 10), null);
  assert.equal(pulled, false);
});

test("bounded reader accepts a body exactly at its byte limit", async () => {
  const request = new Request("https://example.test", {
    method: "POST",
    body: new TextEncoder().encode("exact"),
  });
  assert.equal(await readBodyWithinLimit(request, 5), "exact");
});

test("bounded byte reader returns binary multipart data unchanged", async () => {
  const bytes = new Uint8Array([0, 255, 13, 10, 42]);
  const request = new Request("https://example.test", { method: "POST", body: bytes });
  assert.deepEqual(await readBytesWithinLimit(request, bytes.byteLength), bytes);
});

test("bounded byte reader cancels an oversized binary stream", async () => {
  let cancelled = false;
  const request = new Request("https://example.test", {
    method: "POST",
    body: new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(9)); },
      cancel() { cancelled = true; },
    }),
    duplex: "half",
  });
  assert.equal(await readBytesWithinLimit(request, 8), null);
  assert.equal(cancelled, true);
});
