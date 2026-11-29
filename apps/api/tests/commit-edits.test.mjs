import assert from "node:assert/strict";
import { test } from "node:test";
import { replaceUnique } from "../src/mcp/commit-edits.ts";
test("applies sequential literal replacements", () => {
  assert.equal(
    replaceUnique("abc", [
      { search: "b", replacement: "$&" },
      { search: "$&", replacement: "x" },
    ]),
    "axc",
  );
});
test("rejects absent and ambiguous matches", () => {
  assert.throws(() =>
    replaceUnique("aaa", [{ search: "aa", replacement: "x" }]),
  );
  assert.throws(() =>
    replaceUnique("abc", [{ search: "z", replacement: "x" }]),
  );
});
