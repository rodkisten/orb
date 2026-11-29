import assert from "node:assert/strict";
import { test } from "node:test";
import { planRevert } from "../src/mcp/commit-revert.ts";
const blob = (path, sha) => ({ path, sha, mode: "100644", type: "blob" });
test("restores old blobs and removes added files", () => {
  const a = blob("a", "old"),
    b = blob("a", "new"),
    c = blob("b", "new");
  assert.deepEqual(
    planRevert([a], [b, c], [b, c]).changes.map((x) => [x.path, x.sha]),
    [
      ["a", "old"],
      ["b", null],
    ],
  );
});
test("rejects later edits", () =>
  assert.deepEqual(
    planRevert([blob("a", "old")], [blob("a", "new")], [blob("a", "later")])
      .conflicts,
    ["a"],
  ));
