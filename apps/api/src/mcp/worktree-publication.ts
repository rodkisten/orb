import { z } from "zod";
import { repository } from "./shared";
import { commitBatchSchema } from "./commit-batch-schema";

const sha = z.string().regex(/^[a-f0-9]{40}$/);
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);

export const worktreeCommitSchema = z
  .object({
    repository,
    id: z.string().uuid(),
    fingerprint,
    message: commitBatchSchema.shape.message,
    operationId: z
      .string()
      .min(8)
      .max(100)
      .regex(/^[A-Za-z0-9_.-]+$/),
    allowDefaultBranch: z.boolean().optional(),
  })
  .strict();

export type WorktreeCommitInput = z.infer<typeof worktreeCommitSchema>;

const path = z.string().min(1).max(512);

const file = z.union([
  z
    .object({
      path,
      content: z.string().max(262144),
    })
    .strict(),
  z
    .object({
      path,
      delete: z.literal(true),
    })
    .strict(),
]);

const changeSetSchema = z
  .object({
    id: z.string().uuid(),
    branch: commitBatchSchema.shape.branch,
    baseSha: sha,
    treeSha: sha,
    fingerprint,
    files: z.array(file).max(50),
    fileCount: z.number().int().min(0).max(50),
    payloadBytes: z.number().int().min(0).max(1048576),
    empty: z.boolean(),
  })
  .strict();

const envelopeSchema = z
  .object({
    repository,
    operation: z.literal("changeset"),
    result: changeSetSchema,
  })
  .strict();

export async function publicationFingerprint(baseSha: string, treeSha: string) {
  const bytes = new TextEncoder().encode(
    `orb-worktree-snapshot-v1\0${baseSha}\0${treeSha}`,
  );

  const digest = await crypto.subtle.digest("SHA-256", bytes);

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function prepareWorktreePublication(
  input: WorktreeCommitInput,
  response: unknown,
) {
  const envelope = envelopeSchema.parse(response);
  const value = envelope.result;

  if (
    envelope.repository !== input.repository ||
    value.id !== input.id ||
    value.fingerprint !== input.fingerprint
  ) {
    throw new Error("WORKTREE_PUBLICATION_IDENTITY_MISMATCH");
  }

  const actualFingerprint = await publicationFingerprint(
    value.baseSha,
    value.treeSha,
  );

  if (actualFingerprint !== input.fingerprint) {
    throw new Error("WORKTREE_PUBLICATION_FINGERPRINT_MISMATCH");
  }

  const bytes = new TextEncoder();

  if (
    value.fileCount !== value.files.length ||
    value.empty !== (value.files.length === 0) ||
    value.payloadBytes !== bytes.encode(JSON.stringify(value.files)).length
  ) {
    throw new Error("WORKTREE_PUBLICATION_INVALID_CHANGESET");
  }

  if (value.empty) {
    throw new Error("WORKTREE_PUBLICATION_EMPTY");
  }

  const seen = new Set<string>();

  for (const file of value.files) {
    if (seen.has(file.path)) {
      throw new Error("WORKTREE_PUBLICATION_DUPLICATE_PATH");
    }

    seen.add(file.path);

    if (
      "content" in file &&
      (file.content.includes("\0") ||
        bytes.encode(file.content).length > 262144)
    ) {
      throw new Error("WORKTREE_PUBLICATION_INVALID_CONTENT");
    }
  }

  const commit = commitBatchSchema.parse({
    repository: input.repository,
    branch: value.branch,
    expectedHeadSha: value.baseSha,
    message: input.message,
    files: value.files,
    operationId: input.operationId,
    allowDefaultBranch: input.allowDefaultBranch,
    resumePrepared: true,
    allowSafeRebase: false,
  });

  return {
    commit,
    snapshot: {
      treeSha: value.treeSha,
      fingerprint: value.fingerprint,
    },
  };
}
