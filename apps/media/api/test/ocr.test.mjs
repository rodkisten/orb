import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "./load-worker.mjs";
const { recognizeSource } = await loadModule(
  new URL("../src/ocr.ts", import.meta.url),
);
const key = "originals/tenants/jardim/ocr/fixture";
function environment() {
  const bytes = new Uint8Array([1, 2, 3]);
  return {
    MEDIA_OCR_URL: "https://ocr.example",
    MEDIA_OCR_TOKEN: "x".repeat(32),
    MEDIA_OCR_ACCESS_CLIENT_ID: "fixture-id",
    MEDIA_OCR_ACCESS_CLIENT_SECRET: "fixture-secret",
    MEDIA_BUCKET: {
      get: async () => ({
        size: bytes.length,
        httpMetadata: { contentType: "image/png" },
        body: new ReadableStream({
          start(c) {
            c.close();
          },
        }),
        arrayBuffer: async () => bytes.buffer,
      }),
    },
  };
}
test("returns structured R2 failure without throwing through binding", async () => {
  const env = environment();
  env.MEDIA_BUCKET.get = async () => {
    throw Error("private detail");
  };
  const response = await recognizeSource(env, key);
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "ocr_r2_read_failed");
});
test("never follows OCR origin redirect and validates result", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async (_url, init) => {
      assert.equal(init.redirect, "manual");
      return new Response(null, { status: 302 });
    };
    assert.equal((await recognizeSource(environment(), key)).status, 502);
    globalThis.fetch = async () =>
      Response.json({
        schemaVersion: 1,
        engine: "tesseract",
        text: "Memória visual",
      });
    assert.equal(
      (await (await recognizeSource(environment(), key)).json()).text,
      "Memória visual",
    );
    globalThis.fetch = async () => Response.json({ text: 42 });
    assert.equal((await recognizeSource(environment(), key)).status, 502);
  } finally {
    globalThis.fetch = original;
  }
});
