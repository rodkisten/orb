import {
  githubAppDiagnostics as sharedGithubAppDiagnostics,
  githubToken as sharedGithubToken,
  type GitHubCredentials as SharedCredentials,
} from "../../../core/auth/github-auth";
import { pulse, type PulseEnvironment } from "./pulse.ts";

export { githubAuthMode } from "../../../core/auth/github-auth";
export type GitHubCredentials = SharedCredentials & PulseEnvironment;

export function githubToken(env: GitHubCredentials): Promise<string> {
  return sharedGithubToken(env, {
    transport: {
      fetch: (url, options) => fetch(url as string, options as RequestInit),
      observe: (started, status) => pulse("github.transport", started, status),
    },
    observe: (started, status, operation) =>
      pulse("github.auth", started, status, env, operation),
  });
}


export function githubAppDiagnostics(env: GitHubCredentials) {
  return sharedGithubAppDiagnostics(env, {
    transport: {
      fetch: (url, options) => fetch(url as string, options as RequestInit),
      observe: (started, status) => pulse("github.transport", started, status),
    },
    observe: (started, status, operation) =>
      pulse("github.auth", started, status, env, operation),
  });
}
