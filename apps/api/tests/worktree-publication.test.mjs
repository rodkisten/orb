import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import {
  publicationFingerprint,
  prepareWorktreePublication,
  worktreeCommitSchema,
} from "../src/mcp/worktree-publication.ts";

const baseSha = "a".repeat(40);
const treeSha = "b".repeat(40);

const fingerprint = createHash("sha256")
  .update("orb-worktree-snapshot-v1\0")
  .update(baseSha)
  .update("\0")
  .update(treeSha)
  .digest("hex");

function fixture() {
  const input = {
    repository: "rodkisten/orb",
    id: "12345678-1234-4234-8234-123456789abc",
    fingerprint,
    message: "feat: test snapshot [skip ci]",
    operationId: "worktree-publication-test",
  };

  const files = [
    { path: "src/example.ts", content: "export const x = 1;\n" },
    { path: "old.ts", delete: true },
  ];

  const response = {
    repository: input.repository,
    operation: "changeset",
    result: {
      id: input.id,
      branch: "feat/test",
      baseSha,
      treeSha,
      fingerprint,
      files,
      fileCount: files.length,
      payloadBytes: Buffer.byteLength(JSON.stringify(files)),
      empty: false,
    },
  };

  return { input, response };
}

test("fingerprint matches the Host Agent hashing contract", async () => {
  assert.equal(await publicationFingerprint(baseSha, treeSha), fingerprint);
});

test("prepares immutable publication with safe resume", async () => {
  const { input, response } = fixture();

  const result = await prepareWorktreePublication(input, response);

  assert.equal(result.commit.expectedHeadSha, baseSha);
  assert.equal(result.commit.branch, "feat/test");
  assert.equal(result.commit.operationId, input.operationId);
  assert.equal(result.commit.resumePrepared, true);
  assert.equal(result.commit.allowSafeRebase, false);
  assert.deepEqual(result.commit.files, response.result.files);
  assert.deepEqual(result.snapshot, { treeSha, fingerprint });
});

test("rejects cross-repository change sets", async () => {
  const { input, response } = fixture();

  response.repository = "rodkisten/jardim";

  await assert.rejects(
    prepareWorktreePublication(input, response),
    /IDENTITY_MISMATCH/,
  );
});

test("rejects cross-session change sets", async () => {
  const { input, response } = fixture();

  response.result.id = "22345678-1234-4234-8234-123456789abc";

  await assert.rejects(
    prepareWorktreePublication(input, response),
    /IDENTITY_MISMATCH/,
  );
});

test("rejects modified snapshot tree identity", async () => {
  const { input, response } = fixture();

  response.result.treeSha = "c".repeat(40);

  await assert.rejects(
    prepareWorktreePublication(input, response),
    /FINGERPRINT_MISMATCH/,
  );
});

test("rejects incorrect payload accounting", async () => {
  const { input, response } = fixture();

  response.result.payloadBytes++;

  await assert.rejects(
    prepareWorktreePublication(input, response),
    /INVALID_CHANGESET/,
  );
});

test("rejects duplicate paths", async () => {
  const { input, response } = fixture();

  response.result.files.push(response.result.files[0]);
  response.result.fileCount++;
  response.result.payloadBytes = Buffer.byteLength(
    JSON.stringify(response.result.files),
  );

  await assert.rejects(
    prepareWorktreePublication(input, response),
    /DUPLICATE_PATH/,
  );
});

test("rejects empty snapshots", async () => {
  const { input, response } = fixture();

  Object.assign(response.result, {
    files: [],
    fileCount: 0,
    payloadBytes: 2,
    empty: true,
  });

  await assert.rejects(
    prepareWorktreePublication(input, response),
    /PUBLICATION_EMPTY/,
  );
});

test("rejects untrusted commit operation overrides", () => {
  const { input } = fixture();

  for (const override of [
    { allowSafeRebase: true },
    { branch: "main" },
    { recoverCommitSha: baseSha },
    { expectedHeadSha: baseSha },
    { files: [] },
  ]) {
    assert.equal(
      worktreeCommitSchema.safeParse({
        ...input,
        ...override,
      }).success,
      false,
    );
  }
});

test("rejects unexpected change set file operations", async () => {
  const { input, response } = fixture();

  response.result.files[0].renameTo = "other.ts";

  await assert.rejects(prepareWorktreePublication(input, response));
});
