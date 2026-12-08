const CI_SKIP_DIRECTIVE =
  /\[(?:skip ci|ci skip|no ci|skip actions|actions skip)\]/gi;

export function stripCiSkipDirectives(value: string | null | undefined) {
  return (value ?? "")
    .replace(CI_SKIP_DIRECTIVE, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();
}

export function squashMergePayload(input: {
  title: string;
  body: string | null;
  prNumber: number;
  sha: string;
}) {
  const title = stripCiSkipDirectives(input.title);
  const body = stripCiSkipDirectives(input.body);
  return {
    sha: input.sha,
    merge_method: "squash" as const,
    commit_title:
      (title || "Merge pull request") + " (#" + input.prNumber + ")",
    commit_message: body || "Squash merge prepared by Orb.",
  };
}
