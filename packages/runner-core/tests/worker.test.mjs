import test from "node:test";
import assert from "node:assert/strict";
import { openQueue } from "../src/queue.mjs";
import { createWorker } from "../src/worker.mjs";

const allowedRepositories = ["rodkisten/orb"];
const input = {
  repository: "rodkisten/orb",
  sha: "a".repeat(40),
  task: "test",
};

test("worker completes jobs and prevents overlapping ticks", async () => {
  const queue = openQueue(":memory:", allowedRepositories);
  try {
    const id = queue.enqueue(input);
    const worker = createWorker({
      queue,
      images: {},
      allowedRepositories,
      execute: async () => ({ status: "succeeded" }),
    });
    const first = worker.tick();
    assert.equal(await worker.tick(), false);
    assert.equal(await first, true);
    assert.equal(queue.get(id).state, "succeeded");
  } finally {
    queue.close();
  }
});

test("interrupted jobs are failed rather than replayed", () => {
  const queue = openQueue(":memory:", allowedRepositories);
  try {
    const id = queue.enqueue(input);
    queue.claim();
    assert.equal(queue.recoverInterrupted(), 1);
    assert.equal(queue.get(id).state, "failed");
    assert.equal(queue.claim(), null);
  } finally {
    queue.close();
  }
});
