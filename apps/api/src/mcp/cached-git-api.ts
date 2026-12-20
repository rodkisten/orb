import { GitCache, type GitOperationType } from '../../../../core/efficiency/git-cache.ts';

/** `(path, method?, body?)` — used by git.ts and the quality gates. */
type GitApi = <T>(path: string, method?: string, body?: unknown) => Promise<T>;
/** `(path, body?, method?)` — used by repository-foundation.ts. */
type GitRequest = <T>(path: string, body?: unknown, method?: string) => Promise<T>;

/** One immutable-container read, reported after a miss is filled. */
export type GitCacheEvent = { operation: GitOperationType; hit: boolean };

/**
 * Optional observer for cache decisions. Reporting is best-effort: a throwing
 * observer must never break a Git read, so callers wrap in try/catch.
 */
let onEvent: ((event: GitCacheEvent) => void) | undefined;

/**
 * Register a listener for immutable-read cache hits and misses, or `undefined`
 * to disable reporting. Reporting is global (one process, one observer) so
 * every `GitCache` in the worker feeds the same counters.
 */
export function setGitCacheObserver(observer: ((event: GitCacheEvent) => void) | undefined): void {
  onEvent = observer;
}

function report(operation: GitOperationType, hit: boolean): void {
  if (!onEvent) return;
  try {
    onEvent({ operation, hit });
  } catch {
    // Observability must never change the outcome of a Git read.
  }
}

/**
 * Immutable, content-addressed Git reads. These objects never change for a given
 * SHA, so caching them across calls is safe; every other request passes through.
 */
function classify(path: string): GitOperationType | undefined {
  if (/^\/git\/commits\/[a-f0-9]{40}$/.test(path)) return 'commit';
  if (/^\/git\/trees\/[a-f0-9]{40}(\?recursive=1)?$/.test(path)) return 'tree';
  if (/^\/git\/blobs\/[a-f0-9]{40}$/.test(path)) return 'blob';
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
  if (cached !== undefined) {
    report(operation, true);
    return cached as T;
  }
  const value = await load();
  cache.set(operation, path, value);
  report(operation, false);
  return value;
}

/**
 * Wrap a `(path, method?, body?)` Git API so repeated reads of the same
 * immutable object are served from `cache`.
 */
export function cachedGitApi(api: GitApi, cache: GitCache): GitApi {
  return (async <T>(path: string, method = 'GET', body?: unknown): Promise<T> =>
    cachedRead(cache, path, method === 'GET' && body === undefined, () =>
      api<T>(path, method, body),
    )) as GitApi;
}

/**
 * Wrap a `(path, body?, method?)` request function (repository-foundation) with
 * the same immutable-object caching.
 */
export function cachedGitRequest(request: GitRequest, cache: GitCache): GitRequest {
  return (async <T>(path: string, body?: unknown, method?: string): Promise<T> =>
    cachedRead(cache, path, body === undefined && (method ?? 'GET') === 'GET', () =>
      request<T>(path, body, method),
    )) as GitRequest;
}
