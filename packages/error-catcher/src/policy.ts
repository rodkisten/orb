// Server events contain only explicitly approved operational metadata.
export interface TelemetryEnv {
  RUSTRAK_DSN?: string;
  ORB_RELEASE_SHA?: string;
}
export function validDsn(value?: string): string | undefined {
  try {
    const url = new URL(value ?? '');
    if (url.origin === 'https://errors.migos.club' &&
        /^[a-zA-Z0-9]{12,64}$/.test(url.username) &&
        !url.password && !url.search && !url.hash && /^\/\d+$/.test(url.pathname)) return value;
  } catch { /* Optional configuration. */ }
  return undefined;
}
export function releaseSha(value?: string): string | undefined {
  return value && /^[a-f0-9]{40}$/i.test(value) ? value : undefined;
}
export function limiter(limit = 12, interval = 60_000, now = Date.now) {
  let count = 0;
  let start = now();
  return () => {
    const time = now();
    if (time - start >= interval || time < start) { start = time; count = 0; }
    return count++ < limit;
  };
}
export const dataCollection = {
  userInfo: false, cookies: false, httpHeaders: false,
  httpBodies: [] as ('request' | 'response')[],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false, queues: false,
};
export function eventPolicy(service: string, runtime: string, release?: string) {
  const admit = limiter();
  return <T extends { type: undefined; event_id?: string; timestamp?: number; platform?: string; tags?: Record<string, unknown> }>(event: T) => {
    if (!admit()) return null;
    const tag = event.tags?.source;
    const source = typeof tag === 'string' && /^(http_5xx|queue|startup|shutdown|render|uncaught)$/.test(tag) ? tag : 'uncaught';
    const status = String(event.tags?.status ?? '');
    return {
      type: event.type, event_id: event.event_id, timestamp: event.timestamp,
      platform: event.platform, level: 'error' as const, environment: 'production', release,
      fingerprint: [service, source, /^5\d\d$/.test(status) ? status : 'error'],
      exception: { values: [{ type: 'ServiceError', value: source }] },
      tags: { service, runtime, source, ...(/^5\d\d$/.test(status) ? { status } : {}) },
    };
  };
}
