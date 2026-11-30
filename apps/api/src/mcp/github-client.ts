import { githubFetch as sharedGithubFetch } from "../../../../core/github/github-client";
import { pulse } from "../pulse.ts";

export {
  githubHeaders,
  githubRepositoryUrl,
  githubTimeout,
} from "../../../../core/github/github-client";

export function githubFetch(
  input: string | URL,
  init: RequestInit = {},
): Promise<Response> {
  return sharedGithubFetch(
    {
      fetch: (url, options) => fetch(url as string, options as RequestInit),
      observe: (started, status) => pulse("github.transport", started, status),
    },
    input,
    init,
  );
}
