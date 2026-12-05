type GitHubApi = <T>(
  path: string,
  method?: string,
  body?: unknown,
) => Promise<T>;

type BranchGuardCode =
  | "BRANCH_DELETED"
  | "BRANCH_UNVERIFIABLE"
  | "HEAD_MISMATCH";

export class BranchGuardError extends Error {
  readonly code: BranchGuardCode;
  readonly ref: string;
  readonly expectedHeadSha: string | undefined;
  readonly actualHeadSha: string | undefined;

  constructor(
    code: BranchGuardCode,
    ref: string,
    expectedHeadSha?: string,
    actualHeadSha?: string,
  ) {
    super(code);
    this.name = "BranchGuardError";
    this.code = code;
    this.ref = ref;
    this.expectedHeadSha = expectedHeadSha;
    this.actualHeadSha = actualHeadSha;
  }

  toJSON() {
    return {
      error: this.message,
      code: this.code,
      ref: this.ref,
      expectedHeadSha: this.expectedHeadSha,
      actualHeadSha: this.actualHeadSha,
      retryable: false,
      hint: "Inspect the remote branch before retrying. Never recreate it automatically.",
    };
  }
}

export async function requireBranch(
  api: GitHubApi,
  ref: string,
  expectedHeadSha?: string,
): Promise<{ object: { sha: string } }> {
  let head: { object: { sha: string } };

  try {
    head = await api<{ object: { sha: string } }>(ref);
  } catch (error) {
    const missing =
      error instanceof Error &&
      /GitHub request rejected: 404$/.test(error.message);

    throw new BranchGuardError(
      missing ? "BRANCH_DELETED" : "BRANCH_UNVERIFIABLE",
      ref,
      expectedHeadSha,
    );
  }

  if (!/^[a-f0-9]{40}$/.test(head?.object?.sha ?? "")) {
    throw new BranchGuardError(
      "BRANCH_UNVERIFIABLE",
      ref,
      expectedHeadSha,
    );
  }

  if (expectedHeadSha && head.object.sha !== expectedHeadSha) {
    throw new BranchGuardError(
      "HEAD_MISMATCH",
      ref,
      expectedHeadSha,
      head.object.sha,
    );
  }

  return head;
}
