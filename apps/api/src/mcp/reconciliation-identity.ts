import { operationDigest } from "./commit-journal";

export async function reconciliationAttemptId(input: {
  repository: string;
  branch: string;
  operationId: string;
  fingerprint: string;
  remoteSha: string;
}): Promise<string> {
  const digest = await operationDigest([
    "orb-worktree-reconciliation-v1",
    input.repository.toLowerCase(),
    input.branch,
    input.operationId,
    input.fingerprint,
    input.remoteSha,
  ]);

  return "reconcile-" + digest;
}
