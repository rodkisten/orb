import { openDomMemory } from './dom-memory.mjs';

export function createDomMemory(path, options) {
  let store = null;
  let state = 'starting';
  let accepted = 0;
  let rejected = 0;
  let failures = 0;
  let driftEvents = 0;

  try {
    store = openDomMemory(path, options);
    store.summary();
    state = 'ready';
  } catch {
    try {
      store?.close();
    } catch {}

    store = null;
    state = 'unavailable';
    failures++;
  }

  function execute(operation) {
    if (!store) return null;

    try {
      const result = operation(store);
      state = 'ready';
      return result;
    } catch {
      failures++;
      state = 'degraded';
      return null;
    }
  }

  return {
    observe(input) {
      const result = execute((db) => db.observe(input));

      if (!result) {
        rejected++;
        return null;
      }

      accepted++;

      if (result.changed) {
        driftEvents++;
      }

      return result;
    },

    observeBatch(inputs) {
      const results = execute((db) => db.observeBatch(inputs));

      if (!results) return null;

      for (const result of results) {
        if (result) {
          accepted++;

          if (result.changed) {
            driftEvents++;
          }
        } else {
          rejected++;
        }
      }

      return results;
    },

    health() {
      return {
        version: 1,
        state,
        accepted,
        rejected,
        failures,
        driftEvents,
      };
    },

    summary() {
      return (
        execute((db) => db.summary()) ?? {
          version: 1,
          state,
        }
      );
    },

    page(index) {
      return execute((db) => db.page(index));
    },

    diff() {
      return execute((db) => db.diff());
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
