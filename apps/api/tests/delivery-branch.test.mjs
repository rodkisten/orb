import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const publication = readFileSync(
  new URL("../src/mcp/worktree-commit.ts", import.meta.url),
  "utf8",
);

const delivery = readFileSync(
  new URL("../src/mcp/delivery.ts", import.meta.url),
  "utf8",
);

test("delivery binds publication to the persisted CI branch", () => {
  assert.match(
    delivery,
    /createWorktreeCommitHandler\(env,\s*plan\.ci\.branch\)/,
  );
});

test("branch mismatch is rejected before commit publication", () => {
  const guard = publication.indexOf(
    "prepared.commit.branch !== expectedBranch",
  );

  const mutation = publication.indexOf(
    "return createCommitBatchHandler(env, prepared.snapshot)",
  );

  assert.ok(guard >= 0);
  assert.ok(mutation > guard);
  assert.match(publication, /DELIVERY_BRANCH_MISMATCH/);
  assert.match(publication, /publicationAttempted: false/);
});

test("CI responses use bounded JSON transport", () => {
  assert.match(delivery, /return boundedJson\(response\)/);
  assert.doesNotMatch(delivery, /return response\.json\(\)/);
});
