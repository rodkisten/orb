import { openContractStore } from './contract-store.mjs';

const PAGE_SIZE = 10;

export function createPersistentRegistry(path, options = {}) {
  let store = null;
  let state = 'ready';
  let accepted = 0;
  let rejected = 0;
  let failures = 0;

  try {
    store = openContractStore(path, options);
    store.snapshot();
  } catch {
    try {
      store?.close();
    } catch {}
    store = null;
    state = 'unavailable';
  }

  function health() {
    return {
      version: 1,
      state,
      accepted,
      rejected,
      failures,
    };
  }

  function snapshot() {
    if (!store) return [];
    try {
      return store.snapshot();
    } catch {
      state = 'degraded';
      failures++;
      return [];
    }
  }

  return {
    observe(contract) {
      if (!store) {
        failures++;
        return null;
      }

      try {
        const fingerprint = store.observe(contract);
        if (fingerprint) {
          accepted++;
          state = 'ready';
        } else {
          rejected++;
        }
        return fingerprint;
      } catch {
        failures++;
        state = 'degraded';
        return null;
      }
    },

    health,

    summary() {
      const rows = snapshot();
      return {
        ...health(),
        operations: new Set(rows.map((row) => row.key)).size,
        versions: rows.length,
        pageSize: PAGE_SIZE,
        pages: Math.ceil(rows.length / PAGE_SIZE),
      };
    },

    page(index = 0) {
      if (!Number.isSafeInteger(index) || index < 0 || index > 9999) {
        throw new RangeError('Invalid registry page');
      }

      const rows = snapshot();
      return {
        ...health(),
        page: index,
        total: rows.length,
        pageSize: PAGE_SIZE,
        entries: rows.slice(index * PAGE_SIZE, (index + 1) * PAGE_SIZE),
      };
    },

    close() {
      try {
        store?.close();
      } finally {
        store = null;
        state = 'closed';
      }
    },
  };
}
