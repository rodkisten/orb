import { randomUUID } from 'node:crypto';
import { connectPage } from './x3-cdp.mjs';
import { observeGraphQL } from './graphql-inspector.mjs';

export function createNetworkInspector({
  fetchTargets = async () => {
    const response = await fetch('http://127.0.0.1:9222/json/list', {
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error('Target discovery failed');
    return response.json();
  },
  connect = connectPage,
  maxCaptures = 4,
  onContract = null,
  // Resolves a sessionId to its bound CDP tab id. Injected by the service so
  // captures can be started by session (the primary contract) without callers
  // knowing tab ids. Returns undefined/throws on an unknown session.
  resolveTabId = null,
  // Maps a sessionId to its capture, so network.status/list/get/clear/stop can
  // address a capture by either captureId or sessionId.
  onBind = null,
} = {}) {
  const captures = new Map();
  const reserved = new Set();
  // Maps sessionId -> captureId for captures started by session.
  const sessionCaptures = new Map();
  async function stop(id) {
    const entry = captureOf(id);
    if (!entry || entry.stopped) return false;
    entry.stopped = true;
    clearTimeout(entry.timer);
    try {
      await entry.client.send('Network.disable');
    } catch {}
    entry.observer.finish();
    entry.client.close();
    return true;
  }
  function captureOf(id) {
    return captures.get(id) ?? captures.get(sessionCaptures.get(id));
  }
  function clear(id) {
    const entry = captureOf(id);
    if (!entry || !entry.stopped) return false;
    entry.observer.close();
    clearTimeout(entry.expiry);
    captures.delete(entry.id);
    if (entry.sessionId) sessionCaptures.delete(entry.sessionId);
    return true;
  }
  return {
    async start({
      sessionId,
      tabId,
      operations = [],
      ttlMs = 60000,
      maxEntries = 100,
      maxBodyBytes = 524288,
    }) {
      // Primary contract: address the capture by session. Resolve the bound CDP
      // tab id lazily. An unknown/expired session maps to SESSION_UNAVAILABLE
      // upstream (resolveTabId throws); a missing binding is a clean config
      // error. Raw tabId remains accepted for backwards compatibility.
      if (typeof sessionId === 'string') {
        if (!resolveTabId) throw new Error('Session binding unavailable');
        if (sessionCaptures.has(sessionId)) throw new Error('Capture capacity reached');
        tabId = await resolveTabId(sessionId);
        if (typeof tabId !== 'string') throw new Error('Tab unavailable');
      }
      if (
        typeof tabId !== 'string' ||
        !/^[\w-]{1,128}$/.test(tabId) ||
        !Array.isArray(operations) ||
        operations.length > 100 ||
        operations.some((op) => typeof op !== 'string' || !/^[\w]{1,80}$/.test(op)) ||
        !Number.isSafeInteger(ttlMs) ||
        ttlMs < 1000 ||
        ttlMs > 900000
      )
        throw new Error('Invalid capture configuration');
      if (
        !Number.isSafeInteger(maxEntries) ||
        maxEntries < 1 ||
        maxEntries > 500 ||
        !Number.isSafeInteger(maxBodyBytes) ||
        maxBodyBytes < 1024 ||
        maxBodyBytes > 524288
      )
        throw new Error('Invalid capture limits');
      if (
        reserved.size + [...captures.values()].filter((entry) => !entry.stopped).length >=
          maxCaptures ||
        reserved.has(tabId) ||
        [...captures.values()].some((e) => e.tabId === tabId && !e.stopped)
      )
        throw new Error('Capture capacity reached');
      // Keep completed snapshots bounded.
      const retained = [...captures.values()]
        .filter((entry) => entry.stopped)
        .sort((a, b) => a.startedAt - b.startedAt);

      while (retained.length >= 16) {
        clear(retained.shift().id);
      }

      reserved.add(tabId);
      let client;
      let observer;
      try {
        const target = (await fetchTargets()).find(
          (item) => item.id === tabId && item.type === 'page',
        );
        if (!target || target.webSocketDebuggerUrl !== 'ws://127.0.0.1:9222/devtools/page/' + tabId)
          throw new Error('Tab unavailable');
        client = await connect(target, { timeoutMs: ttlMs + 5000 });
        observer = observeGraphQL(client, {
          operations,
          maxEntries,
          maxBodyBytes,
          ttlMs: 900000,
          onContract,
        });
        await client.send('Network.enable', {
          maxTotalBufferSize: 8388608,
          maxResourceBufferSize: maxBodyBytes,
        });
        const id = randomUUID();
        const entry = {
          id,
          tabId,
          ...(typeof sessionId === 'string' ? { sessionId } : {}),
          client,
          observer,
          stopped: false,
          startedAt: Date.now(),
        };
        captures.set(id, entry);
        if (typeof sessionId === 'string') sessionCaptures.set(sessionId, id);
        entry.timer = setTimeout(() => {
          void stop(id);
        }, ttlMs);
        entry.expiry = setTimeout(async () => {
          await stop(id);
          clear(id);
        }, ttlMs + 900000);
        entry.timer.unref();
        entry.expiry.unref();
        if (typeof sessionId === 'string' && onBind) onBind(sessionId, id);
        return { id, tabId, ttlMs, ...(typeof sessionId === 'string' ? { sessionId } : {}) };
      } catch (error) {
        observer?.close();
        client?.close();
        throw error;
      } finally {
        reserved.delete(tabId);
      }
    },
    get(id, { index = 0, offset = 0, limit = 32000 } = {}) {
      if (
        ![index, offset, limit].every(Number.isSafeInteger) ||
        index < 0 ||
        offset < 0 ||
        limit < 1 ||
        limit > 32000
      )
        throw new Error('Invalid chunk');
      const item = captureOf(id)?.observer.snapshot()[index];
      if (!item) return null;
      const json = JSON.stringify(item);
      return {
        index,
        offset,
        total: json.length,
        chunk: json.slice(offset, offset + limit),
        nextOffset: offset + limit < json.length ? offset + limit : null,
      };
    },
    status(id) {
      const entry = captureOf(id);
      if (!entry) return null;
      return {
        id: entry.id,
        tabId: entry.tabId,
        ...(entry.sessionId ? { sessionId: entry.sessionId } : {}),
        stopped: entry.stopped,
        startedAt: entry.startedAt,
        entries: entry.observer.snapshot().length,
      };
    },
    list(id, { offset = 0, limit = 10 } = {}) {
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 20
      )
        throw new Error('Invalid pagination');
      const entry = captureOf(id);
      if (!entry) return null;
      const items = entry.observer.snapshot();
      const page = [];
      for (const item of items.slice(offset, offset + limit)) {
        const candidate =
          Buffer.byteLength(JSON.stringify(item)) > 100000
            ? { ...item, body: null, schema: null, bodyState: 'transport_limit' }
            : item;
        if (Buffer.byteLength(JSON.stringify([...page, candidate])) > 200000) break;
        page.push(candidate);
      }
      return { total: items.length, items: page };
    },
    activeCount() {
      return reserved.size + [...captures.values()].filter((entry) => !entry.stopped).length;
    },
    stop,
    clear,
    async close() {
      for (const id of captures.keys()) {
        await stop(id);
        clear(id);
      }
    },
  };
}
