import { Worker } from 'node:worker_threads';
import { normalizeDomContract } from './dom-contract.mjs';
import { sanitizePersistentContract } from './persistence-policy.mjs';

export function createAsyncRegistry(
  path,
  { maxPending = 512, timeoutMs = 15000, storeOptions = {} } = {},
) {
  if (!Number.isInteger(maxPending) || maxPending < 1 || maxPending > 4096) {
    throw new RangeError('Invalid queue limit');
  }

  const worker = new Worker(new URL('./registry-worker.mjs', import.meta.url), {
    workerData: { path, options: storeOptions },
  });

  const pending = new Map();
  let sequence = 0;
  let state = 'starting';
  let storage = null;
  let dropped = 0;
  let rejected = 0;
  let failures = 0;
  let completed = 0;
  let latencyMs = 0;
  let closing = false;

  function failAll() {
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.resolve(null);
    }
    pending.clear();
  }

  worker.on('message', (message) => {
    storage = message.health ?? storage;

    if (message.type === 'ready') {
      state = 'running';
      return;
    }

    const item = pending.get(message.id);
    if (!item) return;

    clearTimeout(item.timer);
    pending.delete(message.id);

    completed++;
    latencyMs = Date.now() - item.started;

    if (!message.ok) failures++;

    item.resolve(message.ok ? message.result : null);
  });

  worker.on('error', () => {
    failures++;
    state = 'failed';
    failAll();
  });

  worker.on('exit', () => {
    state = closing ? 'closed' : 'failed';
    failAll();
  });

  function request(operation, payload) {
    if (state === 'failed' || state === 'closed' || (closing && operation !== 'close')) {
      return Promise.resolve(null);
    }

    if (pending.size >= maxPending && operation !== 'close') {
      dropped++;
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      const id = ++sequence;

      const timer = setTimeout(() => {
        failures++;
        state = 'failed';
        failAll();
        void worker.terminate();
      }, timeoutMs);

      timer.unref();

      pending.set(id, {
        resolve,
        timer,
        started: Date.now(),
      });

      try {
        worker.postMessage({ id, operation, payload });
      } catch {
        failures++;
        clearTimeout(timer);
        pending.delete(id);
        resolve(null);
      }
    });
  }

  return {
    observe(input) {
      const contract = sanitizePersistentContract(input);

      if (!contract) {
        rejected++;
        return;
      }

      void request('observe', contract);
    },

    observeDom(input) {
      const contract = normalizeDomContract(input?.counts);
      void request('dom-observe', contract);
    },
    observeDomBatch(inputs) {
      if (!Array.isArray(inputs) || inputs.length > 128) {
        return Promise.resolve(null);
      }

      return request(
        'dom-batch',
        inputs.map((input) => normalizeDomContract(input?.counts)),
      );
    },
    domSummary() {
      return request('dom-summary');
    },
    domPage(index = 0) {
      return request('dom-page', index);
    },
    domDiff() {
      return request('dom-diff');
    },
    health() {
      return {
        version: 1,
        state,
        storage,
        pending: pending.size,
        maxPending,
        dropped,
        rejected,
        failures,
        completed,
        lastLatencyMs: latencyMs,
      };
    },

    summary() {
      return request('summary');
    },

    page(index = 0) {
      return request('page', index);
    },

    async close() {
      if (closing) return;
      closing = true;
      try {
        await request('close');
      } finally {
        await worker.terminate();
        state = 'closed';
      }
    },
  };
}
