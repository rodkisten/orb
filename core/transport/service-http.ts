import type { DedupCache } from "../efficiency/dedup.ts";

export interface ServiceCredentials {
  url?: string;
  token?: string;
  accessId?: string;
  accessSecret?: string;
}

/**
 * Optional in-flight deduplication cache for idempotent GET requests.
 *
 * When registered, `requestService` will return a cached `Response` for a
 * repeated GET (body === undefined) within the dedup TTL. POST requests are
 * never deduplicated because they may carry side effects.
 */
let dedupCache: DedupCache | undefined;

/**
 * Register the deduplication cache used for GET requests. Pass `undefined` to
 * disable deduplication.
 */
export function setDedupCache(cache: DedupCache | undefined): void {
  dedupCache = cache;
}

/**
 * Build the cache key for a GET request. Includes the target origin so that
 * credentials for different services never collide.
 */
function dedupKey(target: URL): string {
  return `GET:${target.toString()}`;
}

export async function requestService(
  config: ServiceCredentials,
  path: string,
  body: unknown,
  timeoutMs: number,
): Promise<Response | undefined> {
  const base = new URL(config.url ?? "");
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    !config.token
  )
    return undefined;
  const target = new URL(path, base);
  if (target.origin !== base.origin || target.username || target.password)
    throw new Error("Invalid service endpoint");

  const isGet = body === undefined;

  // GET deduplication: return the cached response when present.
  if (isGet && dedupCache) {
    const key = dedupKey(target);
    const cached = dedupCache.getString(key);
    if (cached !== undefined) {
      return new Response(cached, {
        status: 200,
        statusText: "OK",
        headers: { "Content-Type": "application/json" },
      });
    }

    const response = await doRequest(config, target, body, timeoutMs);
    if (response && response.status === 200) {
      const text = await response.text();
      dedupCache.setString(key, text);
      return new Response(text, {
        status: 200,
        statusText: "OK",
        headers: { "Content-Type": "application/json" },
      });
    }
    return response;
  }

  return doRequest(config, target, body, timeoutMs);
}

/**
 * Internal request execution. Preserves the GET/POST contract: a defined body
 * produces a POST with a JSON payload; an undefined body produces a GET.
 */
async function doRequest(
  config: ServiceCredentials,
  target: URL,
  body: unknown,
  timeoutMs: number,
): Promise<Response | undefined> {
  const headers = new Headers({
    Authorization: "Bearer " + config.token,
    "Content-Type": "application/json",
  });
  if (config.accessId && config.accessSecret) {
    headers.set("CF-Access-Client-Id", config.accessId);
    headers.set("CF-Access-Client-Secret", config.accessSecret);
  }
  return fetch(target.toString(), {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
}
