import test from "node:test";
import assert from "node:assert/strict";
import { resolveVariant } from "../src/variant-cache.ts";

test("variant cache reuses renders and invalidates replaced originals", async () => {
  const source = "originals/tenants/smoke/test.png";
  const objects = new Map([[source, { etag: "original-1" }]]);
  const bucket = {
    async head(key) { return objects.get(key) ?? null; },
    async put(key, bytes, options) {
      objects.set(key, { bytes, options });
    },
  };
  let renders = 0;
  const render = async () => {
    renders++;
    return new Response(new Uint8Array([1, 2, 3]), {
      headers: { "Content-Type": "image/webp" },
    });
  };
  const run = () => resolveVariant(bucket, "smoke", source, "64x64", "webp", render);
  const first = await run();
  assert.equal(first.cached, false);
  assert.equal((await run()).cached, true);
  assert.equal(renders, 1);
  objects.set(source, { etag: "original-2" });
  const second = await run();
  assert.equal(second.cached, false);
  assert.notEqual(first.key, second.key);
  assert.equal(renders, 2);
});

test("variant cache rejects invalid render MIME without writing", async () => {
  const bucket = {
    async head(key) { return key.startsWith("originals/") ? { etag: "a" } : null; },
    async put() { assert.fail("Unexpected write"); },
  };
  await assert.rejects(resolveVariant(bucket, "smoke",
    "originals/tenants/smoke/test.png", "64x64", "webp",
    async () => new Response("<html>", { headers: { "Content-Type": "text/html" } })),
    /Invalid render response/);
});
