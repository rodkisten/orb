type Compare = {
  status: string;
  total_commits?: number;
  commits?: Array<{
    author?: { login?: string; type?: string } | null;
    committer?: { login?: string; type?: string } | null;
    commit?: {
      author?: { email?: string } | null;
      committer?: { email?: string } | null;
    };
  }>;
};

const trustedBots = new Set([
  "github-actions[bot]",
  "dependabot[bot]",
  "renovate[bot]",
  "botdorod[bot]",
  "orbot[bot]",
]);

export function isTrustedAutomationCommit(
  commit: NonNullable<Compare["commits"]>[number],
): boolean {
  const account = commit.author ?? commit.committer;
  if (
    !account ||
    account.type !== "Bot" ||
    !trustedBots.has(account.login?.toLowerCase() ?? "")
  )
    return false;
  return true;
}

export async function isBotOnlyAdvance(
  api: <T>(path: string, method?: string, body?: unknown) => Promise<T>,
  base: string,
  head: string,
): Promise<boolean> {
  if (base === head) return true;
  const comparison = await api<Compare>(
    "/compare/" + base + "..." + head + "?per_page=100",
  );
  if (
    comparison.status !== "ahead" ||
    !comparison.commits?.length ||
    comparison.total_commits !== comparison.commits.length ||
    comparison.commits.length > 100
  )
    return false;
  return comparison.commits.every(isTrustedAutomationCommit);
}
