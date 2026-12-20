import type { GitHubCredentials } from "./github-auth";

/** Runtime adapters supply credentials; never serialize or log the result. */
export interface GithubCredentialsProvider {
  load(): Promise<GitHubCredentials>;
}
