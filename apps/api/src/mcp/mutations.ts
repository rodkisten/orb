import { mutateResource as sharedMutateResource } from "../../../../core/github/mutations";
import { githubAuthMode, githubToken } from "../github-auth";
import { pulse } from "../pulse";
import type { McpEnv } from "./shared";

export function mutateResource(
  env: McpEnv,
  repo: string,
  path: string,
  method: "POST" | "PATCH" | "PUT",
  body: unknown,
) {
  return sharedMutateResource(
    env,
    {
      transport: {
        fetch: (url, options) => fetch(url as string, options as RequestInit),
        observe: (started, status) =>
          pulse("github.transport", started, status),
      },
      authMode: () => githubAuthMode(env),
      token: () => githubToken(env),
    },
    repo,
    path,
    method,
    body,
  );
}
