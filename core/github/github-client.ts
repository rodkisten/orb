export interface GithubTransport {
  fetch: typeof fetch;
  observe?: (started: number, status: number | null) => void;
}

/** Shared GitHub REST request primitives. Never forward these headers to signed download URLs. */
export function githubHeaders(
  token: string,
  version = "2022-11-28",
  json = true,
): Record<string, string> {
  return {
    Authorization: "Bearer " + token,
    Accept: "application/vnd.github+json",
    ...(json ? { "Content-Type": "application/json" } : {}),
    "User-Agent": "orb-api",
    "X-GitHub-Api-Version": version,
  };
}

export function githubRepositoryUrl(repository: string): string {
  return (
    "https://api.github.com/repos/" +
    repository.split("/").map(encodeURIComponent).join("/")
  );
}

export function githubTimeout(milliseconds = 15000): AbortSignal {
  return AbortSignal.timeout(milliseconds);
}

/** Credential-bearing requests must stay on the GitHub API origin. */
export async function githubFetch(
  transport: GithubTransport,
  input: string | URL,
  init: RequestInit = {},
): Promise<Response> {
  const url = new URL(input);
  if (url.origin !== "https://api.github.com" || url.username || url.password)
    throw new Error("Invalid GitHub API origin");
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  const bodylessMutation =
    ["POST", "PUT", "PATCH"].includes(method) && init.body == null;
  if (bodylessMutation) headers.set("Content-Type", "application/json");
  const started = performance.now();
  let status: number | null = null;
  try {
    const response = await transport.fetch(url.toString(), {
      ...init,
      headers,
      ...(bodylessMutation ? { body: "{}" } : {}),
      redirect: "manual",
      signal: init.signal ?? githubTimeout(),
    });
    status = response.status;
    if (!response.ok)
      console.warn(
        JSON.stringify({
          component: "orb.github.transport",
          method,
          status: response.status,
        }),
      );
    return response;
  } catch (error) {
    console.warn(
      JSON.stringify({
        component: "orb.github.transport",
        method,
        reason: "transport_failure",
        errorType: error instanceof Error ? error.name : "Unknown",
      }),
    );
    throw error;
  } finally {
    transport.observe?.(started, status);
  }
}
