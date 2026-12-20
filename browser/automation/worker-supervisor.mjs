import { Worker } from "node:worker_threads";

export function createWorkerSupervisor({
  url,
  workerData,
  onMessage,
  onFailure,
  maxRestarts = 5,
  baseDelayMs = 100,
  maxDelayMs = 5000,
  stableMs = 30000,
  createWorker = (url, options) => new Worker(url, options),
}) {
  if (
    !Number.isInteger(maxRestarts) ||
    maxRestarts < 0 ||
    maxRestarts > 20 ||
    !Number.isInteger(baseDelayMs) ||
    baseDelayMs < 1 ||
    !Number.isInteger(maxDelayMs) ||
    maxDelayMs < baseDelayMs ||
    !Number.isInteger(stableMs) ||
    stableMs < 1
  ) {
    throw new RangeError("Invalid supervisor options");
  }

  let worker = null;
  let restartTimer = null;
  let stableTimer = null;
  let stopping = false;
  let generation = 0;
  let restarts = 0;
  let consecutiveFailures = 0;
  let crashes = 0;
  let state = "starting";
  let lastFailure = null;
  let retirement = Promise.resolve();

  function clearTimers() {
    clearTimeout(restartTimer);
    clearTimeout(stableTimer);
    restartTimer = null;
    stableTimer = null;
  }

  function scheduleRestart() {
    if (stopping) return;

    if (consecutiveFailures > maxRestarts) {
      state = "exhausted";
      return;
    }

    state = "backoff";

    const delay = Math.min(
      maxDelayMs,
      baseDelayMs * 2 ** Math.min(consecutiveFailures - 1, 20),
    );

    restartTimer = setTimeout(() => {
      restartTimer = null;

      if (stopping) return;

      restarts++;
      spawn();
    }, delay);
  }

  function fail(current, reason) {
    if (stopping || current !== worker) return;

    worker = null;
    clearTimers();

    crashes++;
    consecutiveFailures++;
    lastFailure = reason;
    state = "recovering";

    onFailure(reason);

    // Wait for the previous writer to terminate before
    // opening the same SQLite database again.
    retirement = Promise.resolve()
      .then(() => current.terminate())
      .catch(() => {})
      .then(scheduleRestart);
  }

  function spawn() {
    if (stopping) return;

    generation++;
    state = "starting";

    let current;

    try {
      current = createWorker(url, { workerData });
    } catch {
      crashes++;
      consecutiveFailures++;
      lastFailure = "spawn-failed";

      onFailure(lastFailure);
      scheduleRestart();
      return;
    }

    worker = current;

    current.on("message", (message) => {
      if (worker !== current || stopping) return;

      if (message.type === "ready") {
        state = "running";

        clearTimeout(stableTimer);

        stableTimer = setTimeout(() => {
          consecutiveFailures = 0;
        }, stableMs);

        stableTimer.unref();
      }

      onMessage(message);
    });

    current.on("error", () => {
      fail(current, "worker-error");
    });

    current.on("exit", () => {
      fail(current, "worker-exit");
    });
  }

  return {
    start() {
      if (generation === 0 && !stopping) spawn();
    },

    post(message) {
      if (!worker || stopping || !["starting", "running"].includes(state)) {
        return false;
      }

      try {
        worker.postMessage(message);
        return true;
      } catch {
        fail(worker, "post-failed");
        return false;
      }
    },

    restart(reason = "request-timeout") {
      if (worker) fail(worker, reason);
    },

    health() {
      return {
        version: 1,
        state,
        generation,
        restarts,
        crashes,
        consecutiveFailures,
        lastFailure,
      };
    },

    async close() {
      stopping = true;
      clearTimers();

      const current = worker;
      worker = null;

      try {
        if (current) await current.terminate();
        await retirement;
      } finally {
        state = "closed";
      }
    },
  };
}
