/** Minimal runtime-independent repository authorization configuration. */
export interface RepositoryPolicy {
  ORB_CI_REPOSITORIES?: string;
}

export function repositoryAllowed(
  env: RepositoryPolicy,
  repo: string,
): boolean {
  return (env.ORB_CI_REPOSITORIES ?? "")
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .includes(repo.toLowerCase());
}
export function reply(value: unknown, isError = false) {
  return {
    isError,
    content: [{ type: "text" as const, text: JSON.stringify(value) }],
  };
}
