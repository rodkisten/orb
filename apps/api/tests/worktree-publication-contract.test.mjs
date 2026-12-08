import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(
  new URL("../src/mcp/git.ts", import.meta.url),
  "utf8",
);

test("worktree publication rejects a changed remote base", () => {
  assert.match(
    source,
    /if \(snapshot && rebased\)[\s\S]*?WORKTREE_REMOTE_HEAD_CHANGED/,
  );
});

test("worktree publication requires a persistent journal", () => {
  assert.match(
    source,
    /if \(snapshot && !journal\)[\s\S]*?WORKTREE_JOURNAL_REQUIRED/,
  );
});

test("snapshot identity participates in the operation digest", () => {
  assert.match(
    source,
    /operationDigest\(\[[\s\S]*?snapshot\.treeSha, snapshot\.fingerprint/,
  );
});

test("candidate tree must match snapshot before commit creation", () => {
  const start = source.indexOf(
    "if (snapshot && tree.sha !== snapshot.treeSha)",
  );

  assert.ok(start >= 0);

  const remaining = source.slice(start);
  const rejection = remaining.indexOf("WORKTREE_CANDIDATE_TREE_MISMATCH");
  const creation = remaining.indexOf(
    'commit = await api<{ sha: string }>("/git/commits"',
  );

  assert.ok(rejection >= 0);
  assert.ok(creation > rejection);
});

test("snapshot publication never retries with a new parent", () => {
  assert.match(
    source,
    /if \(snapshot \|\| gatedCandidate\)[\s\S]*?ORB_QUALITY_GATE_REPREPARE_REQUIRED/,
  );
});

test("prepared snapshot parent remains bound to original base", () => {
  assert.match(
    source,
    /snapshot\s*&&\s*prepared\.parents\[0\]\?\.sha !== expectedHeadSha/,
  );
});
