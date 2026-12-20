import { githubAuthMode, githubToken } from "../github-auth";
import { pulse } from "../pulse";
import type { McpEnv } from "./shared";
import type { GithubMutationDependencies } from "../../../../core/github/mutations";

export function githubMutationDependencies(
  env: McpEnv,
): GithubMutationDependencies & { appId?: string } {
  return {
    transport: {
      fetch: (url, options) => fetch(url as string, options as RequestInit),
      observe: (started, status) => pulse("github.transport", started, status),
    },
    authMode: () => githubAuthMode(env),
    token: () => githubToken(env),
    appId: env.ORB_GITHUB_APP_ID,
  };
}
