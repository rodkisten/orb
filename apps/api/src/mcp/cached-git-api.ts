import {
  GitCache,
  type GitOperationType,
} from "../../../../core/efficiency/git-cache.ts";

/** `(path, method?, body?)` — used by git.ts and the quality gates. */
type GitApi = <T>(path: string, method?: string, body?: unknown) => Promise<T>;
/** `(path, body?, method?)` — used by repository-foundation.ts. */
type GitRequest = <T>(
  path: string,
  body?: unknown,
  method?: string,
) => Promise<T>;

/**
 * Immutable, content-addressed Git reads. These objects never change for a given
 * SHA, so caching them across calls is safe; every other request passes through.
 */
function classify(path: string): GitOperationType | undefined {
  if (/^\/git\/commits\/[a-f0-9]{40}$/.test(path)) return "commit";
  if (/^\/git\/trees\/[a-f0-9]{40}(\?recursive=1)?$/.test(path)) return "tree";
  if (/^\/git\/blobs\/[a-f0-9]{40}$/.test(path)) return "blob";
  return undefined;
}

/**
 * Shared cache decision. `load` performs the real network read; a cache entry is
 * consulted only for a GET (no method override, no body) of an immutable path.
 */
async function cachedRead<T>(
  cache: GitCache,
  path: string,
  isGet: boolean,
  load: () => Promise<T>,
): Promise<T> {
  const operation = isGet ? classify(path) : undefined;
  if (!operation) return load();
  const cached = cache.get(operation, path);
  if (cached !== undefined) return cached as T;
  const value = await load();
  cache.set(operation, path, value);
  return value;
}

/**
 * Wrap a `(path, method?, body?)` Git API so repeated reads of the same
 * immutable object are served from `cache`.
 */
export function cachedGitApi(api: GitApi, cache: GitCache): GitApi {
  return (async <T>(path: string, method = "GET", body?: unknown): Promise<T> =>
    cachedRead(cache, path, method === "GET" && body === undefined, () =>
      api<T>(path, method, body),
    )) as GitApi;
}

/**
 * Wrap a `(path, body?, method?)` request function (repository-foundation) with
 * the same immutable-object caching.
 */
export function cachedGitRequest(
  request: GitRequest,
  cache: GitCache,
): GitRequest {
  return (async <T>(
    path: string,
    body?: unknown,
    method?: string,
  ): Promise<T> =>
    cachedRead(
      cache,
      path,
      body === undefined && (method ?? "GET") === "GET",
      () => request<T>(path, body, method),
    )) as GitRequest;
}
