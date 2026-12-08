import assert from "node:assert/strict";
import { test } from "node:test";
import {
  verifyScopedFormatting,
  verifyFormatChanges,
} from "../src/mcp/quality-gate-scope.ts";

const reject = (parent, candidate, formatted) =>
  assert.throws(
    () => verifyScopedFormatting(parent, candidate, formatted),
    /FORMAT_OUTSIDE_DIFF/,
  );

test("allows line replacement, insertion beside changed lines, and new files", () => {
  verifyScopedFormatting(
    "first\nold\nlast\n",
    "first\nnew\nlast\n",
    "first\nnew formatted\nextra\nlast\n",
  );
  verifyScopedFormatting(
    "first\nold\nlast\n",
    "first\nnew\nlast\n",
    "first\nlast\n",
  );
  verifyScopedFormatting(null, "new\n", "formatted\n");
});

test("rejects modifications or insertions outside changed lines", () => {
  const parent = "a\nb\nold\nc\nd\n",
    candidate = "a\nb\nnew\nc\nd\n";
  reject(parent, candidate, "A\nb\nnew formatted\nc\nd\n");
  reject(parent, candidate, "a\nb\nnew\nc\n");
  reject(parent, candidate, "a\nextra\nb\nnew\nc\nd\n");
  reject(parent, candidate, "a\nb\nnew\nc\nd");
  reject(parent, candidate, "a\nb\nnew\nc\nd\nextra\n");
  reject(parent, parent, "changed\n");
});

test("deletion-only diffs cannot authorize adjacent formatting", () => {
  reject("a\nold\nb\n", "a\nb\n", "a\nB\n");
  reject("a\nold\nb\n", "a\nb\n", "a\nnew\nb\n");
});

test("ambiguous repeated lines and moved parent lines stay protected", () => {
  reject("same\nend\n", "same\nsame\nend\n", "same\nformatted\nend\n");
  reject("a\nb\nc\n", "c\na\nb\n", "C\na\nb\n");
  reject("a\nold\nb\n", "a\nnew\nb\n", "a\nnew\nb\nb\n");
});

test("preserves CRLF and missing EOF newline on protected lines", () => {
  verifyScopedFormatting(
    "a\r\nold\r\nb",
    "a\r\nnew\r\nb",
    "a\r\nnew formatted\r\nb",
  );
  reject("a\r\nold\r\nb", "a\r\nnew\r\nb", "a\nnew formatted\r\nb");
  verifyScopedFormatting("a\nold", "a\nnew", "a\nnew formatted\n");
});

test("fails closed when the work budget is exceeded or proof is a no-op", () => {
  assert.throws(
    () =>
      verifyScopedFormatting(
        "old\n",
        "new\n".repeat(3000),
        "formatted\n".repeat(3000),
      ),
    /SCOPE_LIMIT/,
  );
  assert.throws(
    () => verifyScopedFormatting("old\n", "new\n", "new\n"),
    /NOOP/,
  );
});

test("immutable Git object verification rejects wrong parents and non-regular blobs", async () => {
  const old = "a\nold\n",
    current = "a\nnew\n";
  const api =
    (mode = "100644", parent = "parent", truncated = false) =>
    async (path) => {
      if (path === "/git/commits/parent")
        return { tree: { sha: "parent-tree" } };
      if (path === "/git/commits/candidate")
        return { tree: { sha: "candidate-tree" }, parents: [{ sha: parent }] };
      if (path === "/git/trees/parent-tree")
        return {
          tree: [{ path: "a.ts", type: "blob", mode: "100644", sha: "old" }],
        };
      if (path === "/git/trees/candidate-tree")
        return {
          truncated,
          tree: [{ path: "a.ts", type: "blob", mode, sha: "new" }],
        };
      const content = path.endsWith("old") ? old : current;
      return {
        encoding: "base64",
        size: content.length,
        content: btoa(content),
      };
    };
  const changes = [{ path: "a.ts", content: "a\nformatted\n" }];
  await verifyFormatChanges(api(), "parent", "candidate", changes);
  await assert.rejects(
    verifyFormatChanges(api("120000"), "parent", "candidate", changes),
    /INVALID_TARGET/,
  );
  await assert.rejects(
    verifyFormatChanges(api("100644", "wrong"), "parent", "candidate", changes),
    /PARENT_MISMATCH/,
  );
  await assert.rejects(
    verifyFormatChanges(
      api("100644", "parent", true),
      "parent",
      "candidate",
      changes,
    ),
    /TREE_INCOMPLETE/,
  );
});
