import test from "node:test";
import assert from "node:assert/strict";
import { createWorkerPool } from "../src/worker-pool.mjs";

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function eventually(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  throw new Error("Condition not reached");
}

test("worker pool runs independent slots concurrently", async () => {
  const gate = deferred();
  let running = 0;
  let maxRunning = 0;
  let started = 0;

  const workers = Array.from({ length: 2 }, (_, index) => {
    let first = true;
    return {
      activeId: null,
      async tick() {
        if (!first) return false;
        first = false;
        started++;
        this.activeId = "job-" + index;
        running++;
        maxRunning = Math.max(maxRunning, running);
        await gate.promise;
        running--;
        this.activeId = null;
        return true;
      },
      cancel() {
        return false;
      },
      stop() {},
    };
  });

  const pool = createWorkerPool({ workers, intervalMs: 5 });
  pool.start();
  await eventually(() => started === 2);
  assert.equal(maxRunning, 2);
  assert.deepEqual(pool.activeIds.sort(), ["job-0", "job-1"]);
  gate.resolve();
  await pool.stop();
});

test("worker pool delegates cancellation and stops every slot", async () => {
  let stopped = 0;
  const workers = ["a", "b"].map((id) => ({
    activeId: null,
    async tick() {
      return false;
    },
    cancel(value) {
      return value === id;
    },
    stop() {
      stopped++;
    },
  }));
  const pool = createWorkerPool({ workers, intervalMs: 5 });
  assert.equal(pool.cancel("b"), true);
  assert.equal(pool.cancel("missing"), false);
  await pool.stop();
  assert.equal(stopped, 2);
});
