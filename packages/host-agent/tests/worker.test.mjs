import test from "node:test";
import assert from "node:assert/strict";
import { openHostStore } from "../src/store.mjs";
import { createHostWorker } from "../src/worker.mjs";

test("host worker serializes checkout mutations and persists success", async () => {
  const projects = new Map([
    ["orb", { name: "orb", directory: "/tmp/orb", env: { provider: "none" } }],
  ]);
  const store = openHostStore(":memory:", projects);
  const first = store.enqueue({ project: "orb", recipe: "verify" });
  const second = store.enqueue({ project: "orb", recipe: "build" });
  let running = 0;
  let max = 0;
  const worker = createHostWorker({
    store,
    projects,
    dataDirectory: "/tmp",
    stateDirectory: "/tmp",
    path: "/usr/bin",
    env: {},
    execute: async () => {
      running++;
      max = Math.max(max, running);
      await Promise.resolve();
      running--;
      return { status: "succeeded" };
    },
  });
  try {
    await Promise.all([worker.tick(), worker.tick()]);
    assert.equal(store.get(first).state, "succeeded");
    assert.equal(store.get(second).state, "queued");
    await worker.tick();
    assert.equal(store.get(second).state, "succeeded");
    assert.equal(max, 1);
  } finally {
    store.close();
  }
});
