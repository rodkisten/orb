import test from "node:test";
import assert from "node:assert/strict";
import { variantKey } from "../src/variant-key.ts";

test("variant identity is stable and invalidates on source or transform changes", async () => {
  const key = "originals/tenants/jardim/a.jpg";
  const first = await variantKey("jardim", key, "etag1", "64x64", "webp");
  assert.match(first, /^derived\/jardim\/v1\/[a-f0-9]{64}\.webp$/);
  assert.equal(first, await variantKey("jardim", key, "etag1", "64x64", "webp"));
  assert.notEqual(first, await variantKey("jardim", key, "etag2", "64x64", "webp"));
  assert.notEqual(first, await variantKey("jardim", key, "etag1", "128x128", "webp"));
  await assert.rejects(variantKey("vitral", key, "etag1", "64x64", "webp"));
});
