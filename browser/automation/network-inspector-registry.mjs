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
} = {}) {
  const captures = new Map();
  const reserved = new Set();
  async function stop(id) {
    const entry = captures.get(id);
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
  function clear(id) {
    const entry = captures.get(id);
    if (!entry || !entry.stopped) return false;
    entry.observer.close();
    clearTimeout(entry.expiry);
    captures.delete(id);
    return true;
  }
  return {
    async start({
      tabId,
      operations = [],
      ttlMs = 60000,
      maxEntries = 100,
      maxBodyBytes = 524288,
    }) {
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
        captures.size + reserved.size >= maxCaptures ||
        reserved.has(tabId) ||
        [...captures.values()].some((e) => e.tabId === tabId && !e.stopped)
      )
        throw new Error('Capture capacity reached');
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
        const entry = { id, tabId, client, observer, stopped: false, startedAt: Date.now() };
        captures.set(id, entry);
        entry.timer = setTimeout(() => {
          void stop(id);
        }, ttlMs);
        entry.expiry = setTimeout(async () => {
          await stop(id);
          clear(id);
        }, ttlMs + 900000);
        entry.timer.unref();
        entry.expiry.unref();
        return { id, tabId, ttlMs };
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
      const item = captures.get(id)?.observer.snapshot()[index];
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
      const entry = captures.get(id);
      if (!entry) return null;
      return {
        id,
        tabId: entry.tabId,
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
      const entry = captures.get(id);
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
