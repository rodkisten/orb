import { normalizeDomContract } from "./dom-contract.mjs";
import { sanitizePersistentContract } from "./persistence-policy.mjs";
import { createWorkerSupervisor } from "./worker-supervisor.mjs";

const writes = new Set(["observe", "dom-observe", "dom-batch"]);

export function createAsyncRegistry(
  path,
  {
    maxPending = 512,
    timeoutMs = 8000,
    storeOptions = {},
    domPath,
    supervisorOptions = {},
    domBatchSize = 32,
    domFlushMs = 25,
  } = {},
) {
  if (
    !Number.isInteger(maxPending) ||
    maxPending < 1 ||
    maxPending > 4096 ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 60000 ||
    !Number.isInteger(domBatchSize) ||
    domBatchSize < 1 ||
    domBatchSize > 128 ||
    !Number.isInteger(domFlushMs) ||
    domFlushMs < 1 ||
    domFlushMs > 1000
  ) {
    throw new RangeError("Invalid registry limits");
  }

  const pending = new Map();

  let sequence = 0;
  let storage = null;
  let dropped = 0;
  let rejected = 0;
  let failures = 0;
  let completed = 0;
  let uncertainWrites = 0;
  let latencyMs = 0;
  let maxLatencyMs = 0;
  let highWaterMark = 0;
  let domBatches = 0;
  let domObservations = 0;
  let domBuffer = [];
  let flushTimer = null;
  let closing = false;
  let closePromise = null;

  function pendingWeight() {
    let weight = 0;

    for (const item of pending.values()) {
      weight += item.weight;
    }

    return weight;
  }

  function queued() {
    return pendingWeight() + domBuffer.length;
  }

  function updateHighWater() {
    highWaterMark = Math.max(highWaterMark, queued());
  }

  function failAll() {
    storage = null;

    for (const item of pending.values()) {
      clearTimeout(item.timer);

      if (writes.has(item.operation)) {
        uncertainWrites += item.weight;
      }

      item.resolve(null);
    }

    pending.clear();

    // Buffered observations have not been sent.
    // Account for their loss separately.
    dropped += domBuffer.length;
    domBuffer = [];

    clearTimeout(flushTimer);
    flushTimer = null;
  }

  const supervisor = createWorkerSupervisor({
    ...supervisorOptions,

    url: new URL("./registry-worker.mjs", import.meta.url),

    workerData: {
      path,
      options: storeOptions,
      domPath,
    },

    onFailure() {
      failures++;
      failAll();
    },

    onMessage(message) {
      storage = message.health ?? storage;

      if (message.type === "ready") return;

      const item = pending.get(message.id);
      if (!item) return;

      clearTimeout(item.timer);
      pending.delete(message.id);

      completed++;
      latencyMs = Date.now() - item.started;
      maxLatencyMs = Math.max(maxLatencyMs, latencyMs);

      if (!message.ok) failures++;

      item.resolve(message.ok ? message.result : null);
    },
  });

  function request(operation, payload, weight = 1) {
    if (closing && operation !== "close") {
      return Promise.resolve(null);
    }

    const state = supervisor.health().state;

    if (!["starting", "running"].includes(state)) {
      if (writes.has(operation)) dropped += weight;
      return Promise.resolve(null);
    }

    // Reserve a small control lane for reads.
    // FIFO ordering remains intact.
    const control = !writes.has(operation);
    const limit = maxPending + (control ? 8 : 0);

    if (pendingWeight() + weight > limit && operation !== "close") {
      dropped += weight;
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      const id = ++sequence;

      const timer = setTimeout(() => {
        supervisor.restart("request-timeout");
      }, timeoutMs);

      timer.unref();

      pending.set(id, {
        resolve,
        timer,
        operation,
        weight,
        started: Date.now(),
      });

      updateHighWater();

      if (
        !supervisor.post({
          id,
          operation,
          payload,
        })
      ) {
        clearTimeout(timer);

        if (pending.delete(id)) {
          if (writes.has(operation)) {
            dropped += weight;
          }
        }

        resolve(null);
      }
    });
  }

  function flushDom() {
    clearTimeout(flushTimer);
    flushTimer = null;

    if (!domBuffer.length) return;

    const batch = domBuffer;
    domBuffer = [];

    domBatches++;

    void request("dom-batch", batch, batch.length);
  }

  function read(operation, payload) {
    flushDom();
    return request(operation, payload);
  }

  supervisor.start();

  return {
    observe(input) {
      const contract = sanitizePersistentContract(input);

      if (!contract) {
        rejected++;
        return Promise.resolve(null);
      }

      if (closing || queued() >= maxPending) {
        dropped++;
        return Promise.resolve(null);
      }

      flushDom();

      return request("observe", contract);
    },

    observeDom(input) {
      const contract = normalizeDomContract(input?.counts);

      if (!Object.values(contract.counts).some((value) => value !== null)) {
        rejected++;
        return;
      }

      const state = supervisor.health().state;

      if (
        closing ||
        queued() >= maxPending ||
        !["starting", "running"].includes(state)
      ) {
        dropped++;
        return;
      }

      domBuffer.push(contract);
      domObservations++;
      updateHighWater();

      if (domBuffer.length >= domBatchSize) {
        flushDom();
      } else if (!flushTimer) {
        flushTimer = setTimeout(flushDom, domFlushMs);
      }
    },

    observeDomBatch(inputs) {
      if (!Array.isArray(inputs) || inputs.length > 128) {
        return Promise.resolve(null);
      }

      flushDom();

      return request(
        "dom-batch",
        inputs.map((input) => normalizeDomContract(input?.counts)),
        inputs.length,
      );
    },

    domSummary() {
      return read("dom-summary");
    },

    domPage(index = 0) {
      return read("dom-page", index);
    },

    domDiff() {
      return read("dom-diff");
    },

    summary() {
      return read("summary");
    },

    page(index = 0) {
      return read("page", index);
    },

    history(input) {
      return read("history", input);
    },

    diff(input) {
      return read("diff", input);
    },

    health() {
      const worker = supervisor.health();

      return {
        version: 2,
        state: worker.state,
        storage,
        worker,
        pending: queued(),
        pendingMessages: pending.size,
        pendingWeight: pendingWeight(),
        controlReserve: 8,
        maxPending,
        bufferedDom: domBuffer.length,
        dropped,
        rejected,
        failures,
        completed,
        uncertainWrites,
        highWaterMark,
        domBatches,
        domObservations,
        lastLatencyMs: latencyMs,
        maxLatencyMs,
      };
    },

    close() {
      if (closePromise) return closePromise;

      flushDom();
      closing = true;

      closePromise = (async () => {
        try {
          await request("close");
        } finally {
          await supervisor.close();
          failAll();
        }
      })();

      return closePromise;
    },
  };
}
