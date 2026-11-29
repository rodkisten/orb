import assert from "node:assert/strict";
import { test } from "node:test";
import { applyHunks } from "../src/mcp/commit-edits.ts";
test("applies exact unified hunks", () => {
  assert.equal(
    applyHunks("a\nb\nc\n", "@@ -1,3 +1,3 @@\n a\n-b\n+B\n c"),
    "a\nB\nc\n",
  );
});
test("rejects stale context and invalid counts", () => {
  assert.throws(() => applyHunks("a\n", "@@ -1 +1 @@\n-b\n+c"));
  assert.throws(() => applyHunks("a\n", "@@ -1 +1,2 @@\n-a\n+b"));
});
test("supports insertion without fuzzy matching", () => {
  assert.equal(applyHunks("a\n", "@@ -1,0 +2 @@\n+b"), "a\nb\n");
});
