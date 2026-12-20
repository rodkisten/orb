import { GitCache, type GitOperationType } from '../../../../core/efficiency/git-cache.ts';

type GitApi = <T>(path: string, method?: string, body?: unknown) => Promise<T>;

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
 * Wrap a Git API so repeated reads of the same immutable object are served from
 * `cache`. Only GETs of content-addressed paths are cached; writes and mutable
 * lookups (refs, compare, pulls) always hit the origin.
 */
export function cachedGitApi(api: GitApi, cache: GitCache): GitApi {
  return (async <T>(path: string, method = 'GET', body?: unknown): Promise<T> => {
    const operation = method === 'GET' && body === undefined ? classify(path) : undefined;
    if (!operation) return api<T>(path, method, body);
    const cached = cache.get(operation, path);
    if (cached !== undefined) return cached as T;
    const value = await api<T>(path, method, body);
    cache.set(operation, path, value);
    return value;
  }) as GitApi;
}
