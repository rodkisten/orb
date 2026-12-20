import { createSessionRegistry } from "./session-registry.mjs";

function describeHealth(sessions, { stopping, maxSessions, ttlMs, sweepMs }) {
  return {
    version: 1,
    state: stopping ? "stopping" : "running",
    sessions: sessions.length,
    busy: sessions.filter((item) => item.busy).length,
    manual: sessions.filter((item) => item.mode === "manual").length,
    draining: sessions.filter((item) => item.mode === "draining").length,
    capacity: maxSessions,
    ttlMs,
    sweepMs,
  };
}

export function createSessionDaemon({
  context,
  ttlMs = 300_000,
  maxSessions = 4,
  sweepMs = 5_000,
  now = Date.now,
  onError = () => {},
}) {
  if (!Number.isSafeInteger(sweepMs) || sweepMs < 100) {
    throw new Error("Invalid sweep interval");
  }

  const registry = createSessionRegistry({
    context,
    ttlMs,
    maxSessions,
    now,
  });

  let stopping = false;
  let sweeping = null;
  let shutdown = null;

  function assertRunning() {
    if (stopping) {
      throw new Error("Session daemon stopping");
    }
  }

  function sweep() {
    if (stopping) return Promise.resolve([]);

    sweeping ??= registry.sweep().finally(() => {
      sweeping = null;
    });

    return sweeping;
  }

  const timer = setInterval(() => {
    sweep().catch(onError);
  }, sweepMs);

  timer.unref();

  return {
    async create() {
      assertRunning();
      await sweep();
      assertRunning();
      return registry.open();
    },

    list() {
      return registry.list();
    },

    status(id) {
      const session = registry.list().find((item) => item.id === id);

      if (!session) {
        throw new Error("Session unavailable");
      }

      return session;
    },

    async run(id, operation) {
      assertRunning();
      return registry.run(id, operation);
    },

    // CDP tab id for a session, resolved lazily and cached. Throws
    // SESSION_UNAVAILABLE when the session is gone/expired.
    async tabId(id) {
      assertRunning();
      return registry.tabId(id);
    },

    async close(id) {
      assertRunning();
      await registry.close(id);
      return { closed: true };
    },

    async pause(id) {
      assertRunning();
      return registry.pause(id);
    },

    async resume(id) {
      assertRunning();
      return registry.resume(id);
    },

    async takeover(id) {
      assertRunning();
      await registry.takeover(id);
      return { released: true };
    },

    sweep,

    health() {
      return describeHealth(registry.list(), {
        stopping,
        maxSessions,
        ttlMs,
        sweepMs,
      });
    },

    stop() {
      if (shutdown) return shutdown;

      stopping = true;
      clearInterval(timer);

      shutdown = Promise.resolve(sweeping)
        .catch(onError)
        .then(() => registry.stop());

      return shutdown;
    },
  };
}
