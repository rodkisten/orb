import { inferSchema } from './schema-inference.mjs';

const sensitive =
  /token|secret|password|cookie|authorization|email|phone|address|credential|session|csrf|private|message|text|name|location|birth/i;
const safeKey = /^[A-Za-z_][A-Za-z0-9_]{0,79}$/;

export function sanitize(value, depth = 0, budget = { left: 4096 }) {
  if (--budget.left < 0 || depth > 12) return '[truncated]';
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  // Keep string types, never arbitrary private scalar values.
  if (typeof value === 'string') return '[redacted]';
  if (Array.isArray(value)) return value.slice(0, 100).map((v) => sanitize(v, depth + 1, budget));
  if (!value || typeof value !== 'object') return null;
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, 100)
      .filter(
        ([key]) => safeKey.test(key) && !['__proto__', 'constructor', 'prototype'].includes(key),
      )
      .map(([key, val]) => [
        key,
        sensitive.test(key) ? '[redacted]' : sanitize(val, depth + 1, budget),
      ]),
  );
}

export function parseGraphQL(request) {
  try {
    // CORS probes are not GraphQL executions and have no response contract.
    if (!['GET', 'POST'].includes(request.method)) return null;
    const url = new URL(request.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    const match = url.pathname.match(/\/graphql\/([\w-]{1,128})\/([\w]{1,80})\/?$/);
    if (!match && !/\/graphql\/?$/.test(url.pathname)) return null;
    const body =
      request.postData && request.postData.length <= 262144 ? JSON.parse(request.postData) : {};
    const field = (key) => body[key] ?? JSON.parse(url.searchParams.get(key) || '{}');
    const operation = match?.[2] ?? body.operationName ?? url.searchParams.get('operationName');
    if (typeof operation !== 'string' || !safeKey.test(operation)) return null;
    // Preserve known GraphQL routes only; never retain query strings, fragments,
    // or arbitrary path prefixes that may embed private identifiers.
    const safePath = /^\/(?:i\/api\/|api\/)?graphql(?:\/[\w-]{1,128}\/[\w]{1,80})?\/?$/;
    return {
      operation,
      queryId: match?.[1] ?? null,
      method: request.method,
      endpoint: safePath.test(url.pathname) ? url.origin + url.pathname : null,
      variables: sanitize(field('variables')),
      features: sanitize(field('features')),
      fieldToggles: sanitize(field('fieldToggles')),
    };
  } catch {
    return null;
  }
}

export function observeGraphQL(
  client,
  {
    operations = [],
    maxEntries = 100,
    maxBodyBytes = 524288,
    ttlMs = 900000,
    onContract = null,
  } = {},
) {
  if (
    ![maxEntries, maxBodyBytes, ttlMs].every(Number.isSafeInteger) ||
    maxEntries < 1 ||
    maxEntries > 500 ||
    maxBodyBytes < 1 ||
    maxBodyBytes > 524288 ||
    ttlMs < 1000 ||
    ttlMs > 900000
  )
    throw new RangeError('Invalid capture limits');
  const entries = new Map();
  const finalized = new WeakSet();
  const reading = new WeakSet();
  let closed = false;
  let finished = false;
  const keys = (value) =>
    value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : [];

  function publish(entry) {
    if (finalized.has(entry)) return;
    finalized.add(entry);
    if (!onContract) return;
    if (entry.requestMetadata) {
      const pending = entry.requestMetadata;
      entry.requestMetadata = null;
      pending.finally(() => emitContract(entry));
      return;
    }
    emitContract(entry);
  }

  function emitContract(entry) {
    // Only structural metadata crosses the durable boundary.
    try {
      const result = onContract({
        operation: entry.operation,
        queryId: entry.queryId,
        method: entry.method,
        endpoint: entry.endpoint,
        variables: keys(entry.variables),
        features: keys(entry.features),
        fieldToggles: keys(entry.fieldToggles),
        ...(entry.bodyState === 'captured' && entry.status >= 200 && entry.status < 300
          ? { responseSchema: entry.schema }
          : {}),
      });
      Promise.resolve(result).catch(() => {});
    } catch {}
  }

  function discard(id, entry) {
    publish(entry);
    entries.delete(id);
  }

  const sweep = () => {
    for (const [id, entry] of entries) {
      if (Date.now() - entry.at >= ttlMs) discard(id, entry);
    }
  };
  const unsubscribe = client.subscribe(async (method, params) => {
    if (closed || finished) return;
    sweep();
    const id = params.requestId;
    if (method === 'Network.requestWillBeSent') {
      entries.delete(id);
      const parsed = parseGraphQL(params.request);
      if (!parsed || (operations.length && !operations.includes(parsed.operation))) return;
      const entry = { ...parsed, at: Date.now(), bodyState: 'pending' };
      entries.set(id, entry);
      if (
        params.request.method === 'POST' &&
        params.request.hasPostData &&
        !params.request.postData
      ) {
        let timer;
        const timeout = new Promise((resolve) => {
          timer = setTimeout(() => resolve(null), 1000);
          timer.unref?.();
        });
        const read = Promise.resolve()
          .then(() => client.send('Network.getRequestPostData', { requestId: id }))
          .catch(() => null);
        entry.requestMetadata = Promise.race([read, timeout])
          .then((result) => {
            const data = result?.postData;
            if (
              entries.get(id) !== entry ||
              typeof data !== 'string' ||
              Buffer.byteLength(data, 'utf8') > 262144
            )
              return;
            const recovered = parseGraphQL({ ...params.request, postData: data });
            if (
              !recovered ||
              recovered.operation !== entry.operation ||
              recovered.endpoint !== entry.endpoint
            )
              return;
            entry.variables = recovered.variables;
            entry.features = recovered.features;
            entry.fieldToggles = recovered.fieldToggles;
          })
          .finally(() => clearTimeout(timer));
      }
      if (entries.size > maxEntries) {
        const [oldId, oldEntry] = entries.entries().next().value;
        discard(oldId, oldEntry);
      }
      return;
    }
    const entry = entries.get(id);
    if (!entry || finalized.has(entry)) return;
    if (method === 'Network.responseReceived') {
      entry.status = params.response.status;
      entry.rateLimits = Object.fromEntries(
        Object.entries(params.response.headers ?? {})
          .map(([key, value]) => [key.toLowerCase(), String(value)])
          .filter(
            ([key, value]) =>
              /^(x-rate-limit-(limit|remaining|reset)|retry-after)$/.test(key) &&
              /^\d{1,16}$/.test(value),
          ),
      );
    }
    if (method === 'Network.loadingFailed') {
      entry.bodyState = 'failed';
      publish(entry);
      return;
    }
    if (method !== 'Network.loadingFinished' || reading.has(entry)) return;
    reading.add(entry);
    let bodyStage = 'cdp';
    try {
      const result = await client.send('Network.getResponseBody', { requestId: id });
      if (closed || finished || finalized.has(entry) || entries.get(id) !== entry) return;
      bodyStage = 'decode';
      const bytes = Buffer.from(result.body, result.base64Encoded ? 'base64' : 'utf8');
      if (bytes.length > maxBodyBytes) {
        entry.bodyState = 'too_large';
        return;
      }
      bodyStage = 'json';
      const body = JSON.parse(bytes.toString('utf8'));
      bodyStage = 'schema';
      entry.schema = inferSchema(body);
      entry.body = sanitize(body);
      entry.bodyState = 'captured';
    } catch {
      if (!finished && !finalized.has(entry)) {
        entry.bodyState = 'unavailable';
        entry.bodyFailureStage = bodyStage;
      }
    } finally {
      publish(entry);
    }
  });

  function finish() {
    if (finished) return;
    finished = true;
    unsubscribe();
    for (const entry of entries.values()) {
      if (entry.bodyState === 'pending') entry.bodyState = 'unavailable';
      publish(entry);
    }
  }

  return {
    finish,
    snapshot() {
      sweep();
      if (closed) return [];
      return structuredClone([...entries.values()].map(({ requestMetadata, ...entry }) => entry));
    },
    close() {
      const pending = [...entries.values()].map((entry) => entry.requestMetadata).filter(Boolean);
      finish();
      closed = true;
      if (pending.length) Promise.allSettled(pending).then(() => entries.clear());
      else entries.clear();
    },
  };
}
