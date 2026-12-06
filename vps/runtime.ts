import {
  githubAuthMode,
  githubToken,
  type GitHubCredentials,
} from "../core/auth/github-auth";
import type { GithubCredentialsProvider } from "../core/auth/credentials-provider";
import type { RepositoryPolicy } from "../core/contracts";
import {
  createFileIntelligence,
  type FileIntelligenceDependencies,
} from "../core/file-intelligence/service";
import { createPulse, type PulseSink } from "../core/telemetry/pulse";

export function environmentCredentials(
  env: NodeJS.ProcessEnv = process.env,
): GithubCredentialsProvider {
  return {
    async load(): Promise<GitHubCredentials> {
      return {
        ORB_GITHUB_APP_ID: env.ORB_GITHUB_APP_ID,
        ORB_GITHUB_APP_INSTALLATION_ID: env.ORB_GITHUB_APP_INSTALLATION_ID,
        ORB_GITHUB_APP_PRIVATE_KEY: env.ORB_GITHUB_APP_PRIVATE_KEY,
        ORB_CI_READ_TOKEN: env.ORB_CI_READ_TOKEN,
      };
    },
  };
}

export async function createVpsRuntime(options: {
  credentials: GithubCredentialsProvider;
  policy: RepositoryPolicy;
  index: FileIntelligenceDependencies["index"];
  sink?: PulseSink;
}) {
  const credentials = await options.credentials.load();
  const pulse = createPulse(
    options.sink ??
      ((event) => console.info(JSON.stringify({ ...event, runtime: "vps" }))),
  );
  const transport = {
    fetch: globalThis.fetch.bind(globalThis),
    observe: (started: number, status: number | null) =>
      pulse.record("github.transport", started, status),
  };
  const token = () =>
    githubToken(credentials, {
      transport,
      observe: (started, status, operation) =>
        pulse.record("github.auth", started, status, operation),
    });
  const fileIntelligence = createFileIntelligence(options.policy, {
    transport,
    token,
    index: options.index,
  });
  return {
    pulse,
    transport,
    token,
    authMode: () => githubAuthMode(credentials),
    fileIntelligence,
  };
}
