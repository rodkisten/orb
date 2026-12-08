import { githubFetch } from "./github-client";
import type { GithubTransport } from "./github-client";
import {
  githubHeaders,
  githubRepositoryUrl,
  githubTimeout,
} from "./github-client";
import { repositoryAllowed, reply, type RepositoryPolicy } from "../contracts";

export interface GithubMutationDependencies {
  transport: GithubTransport;
  authMode: () => string;
  token: () => Promise<string>;
}
export async function mutateResource(
  env: RepositoryPolicy,
  dependencies: GithubMutationDependencies,
  repo: string,
  path: string,
  method: "POST" | "PATCH" | "PUT",
  body: unknown,
) {
  if (!repositoryAllowed(env, repo))
    return reply({ error: "Repository unavailable" }, true);
  if (dependencies.authMode() !== "app")
    return reply({ error: "GitHub App required" }, true);
  try {
    const token = await dependencies.token();
    const response = await githubFetch(
      dependencies.transport,
      githubRepositoryUrl(repo) + path,
      {
        method,
        headers: githubHeaders(token, "2022-11-28", true),
        body: JSON.stringify(body),
        signal: githubTimeout(15000),
      },
    );
    if (!response.ok)
      return reply(
        { error: "GitHub rejected operation", status: response.status },
        true,
      );
    const raw: unknown = await response.json().catch(() => null);
    const data =
      raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
    return reply({
      accepted: true,
      id: data?.id,
      number: data?.number,
      url: data?.html_url,
      name: data?.name,
    });
  } catch {
    return reply(
      { error: "Write not confirmed; inspect resource before retrying" },
      true,
    );
  }
}
