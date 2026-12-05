import test from "node:test";
import assert from "node:assert/strict";

import {
  requireBranch,
  BranchGuardError,
} from "../src/mcp/branch-guard.ts";

const ref = "/git/refs/heads/feature/example";
const sha = "a".repeat(40);
const otherSha = "b".repeat(40);

const remote = (sha) => async () => ({
  object: { sha },
});

test("allows an existing remote branch", async () => {
  const head = await requireBranch(remote(sha), ref);
  assert.equal(head.object.sha, sha);
});

test("allows matching remote HEAD", async () => {
  await requireBranch(remote(sha), ref, sha);
});

test("blocks a deleted remote branch", async () => {
  await assert.rejects(
    requireBranch(async () => {
      throw new Error("GitHub request rejected: 404");
    }, ref),
    { code: "BRANCH_DELETED" },
  );
});

test("blocks writes when GitHub is unavailable", async () => {
  for (const status of [401, 403, 429, 500, 503]) {
    await assert.rejects(
      requireBranch(async () => {
        throw new Error(`GitHub request rejected: ${status}`);
      }, ref),
      { code: "BRANCH_UNVERIFIABLE" },
    );
  }
});

test("blocks a changed remote HEAD", async () => {
  await assert.rejects(
    requireBranch(remote(otherSha), ref, sha),
    (error) => {
      assert.ok(error instanceof BranchGuardError);
      assert.equal(error.code, "HEAD_MISMATCH");
      assert.equal(error.expectedHeadSha, sha);
      assert.equal(error.actualHeadSha, otherSha);
      return true;
    },
  );
});

test("rejects malformed remote references", async () => {
  for (const value of [null, {}, { object: {} }]) {
    await assert.rejects(
      requireBranch(async () => value, ref),
      { code: "BRANCH_UNVERIFIABLE" },
    );
  }
});

test("detects deletion during quality gate execution", async () => {
  let deleted = false;

  const api = async () => {
    if (deleted) {
      throw new Error("GitHub request rejected: 404");
    }
    return { object: { sha } };
  };

  await requireBranch(api, ref, sha);
  deleted = true;

  await assert.rejects(
    requireBranch(api, ref, sha),
    { code: "BRANCH_DELETED" },
  );
});

test("never recommends automatic branch recreation", () => {
  const error = new BranchGuardError(
    "BRANCH_DELETED",
    ref,
    sha,
  ).toJSON();

  assert.equal(error.retryable, false);
  assert.match(error.hint, /Never recreate/);
});
