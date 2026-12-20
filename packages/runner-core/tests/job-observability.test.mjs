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

test("claim records executor identity, stage and heartbeat baseline", () => {
  const queue = openQueue(":memory:", allowedRepositories);

  try {
    const id = queue.enqueue(input);
    const claimed = queue.claim("exec-1");

    assert.equal(claimed.id, id);
    assert.equal(claimed.executor_id, "exec-1");
    assert.equal(claimed.stage, "claimed");
    assert.ok(Number.isInteger(claimed.claimed_at));
    assert.equal(claimed.claimed_at, claimed.heartbeat_at);
  } finally {
    queue.close();
  }
});

test("heartbeat renews lease and rejects non-running jobs", () => {
  const queue = openQueue(":memory:", allowedRepositories);

  try {
    const id = queue.enqueue(input);

    queue.claim("exec-1");
    assert.equal(queue.heartbeat(id, { stage: "executing" }), true);
    assert.equal(queue.get(id).stage, "executing");
    queue.finish(id, { status: "succeeded" });
    assert.equal(queue.heartbeat(id, { stage: "nolonger" }), false);
  } finally {
    queue.close();
  }
});

test("expireLeases fails a job whose heartbeat is older than the ttl", async () => {
  const queue = openQueue(":memory:", allowedRepositories);

  try {
    const id = queue.enqueue(input);

    queue.claim("exec-1");
    // Simulate a wedged executor: wait past a tiny ttl without heartbeating.
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(queue.expireLeases(10), 1);
    assert.equal(queue.get(id).state, "failed");
    assert.deepEqual(JSON.parse(queue.get(id).result), {
      status: "failed",
      reason: "lease_expired",
    });
    assert.equal(queue.expireLeases(10), 0);
  } finally {
    queue.close();
  }
});

test("diagnostics tracks queued age and state histogram (starvation signal)", () => {
  const queue = openQueue(":memory:", allowedRepositories);

  try {
    queue.enqueue(input);
    queue.enqueue({ ...input, sha: "b".repeat(40) });

    const stats = queue.diagnostics();

    assert.equal(stats.total, 2);
    assert.equal(stats.byState.queued, 2);
    assert.ok(stats.oldestQueued.id);
    assert.ok(stats.oldestQueued.ageMs >= 0);
  } finally {
    queue.close();
  }
});

test("worker persists stage transitions through heartbeat", async () => {
  const stages = [];
  const queue = {
    claim: () => ({
      id: "job-1",
      created_at: 1000,
      started_at: 1250,
      repository: "rodkisten/orb",
      sha: "a".repeat(40),
      task: "test",
    }),
    finish: () => true,
    heartbeat: (_id, { stage }) => {
      if (stage) stages.push(stage);

      return true;
    },
  };
  const worker = createWorker({
    queue,
    images: { resolve: () => "orb@sha256:" + "b".repeat(64) },
    executorId: "exec-1",
    heartbeatMs: 0,
    allowedRepositories: ["rodkisten/orb"],
    ensureImage: async () => {},
    execute: async (_input, options) => {
      await options.resolvePreparedImage("rodkisten/orb", "a".repeat(40));

      return { status: "succeeded" };
    },
  });

  await worker.tick();
  assert.equal(stages[0], "resolving_image");
  assert.ok(stages.includes("image_ready"));
  assert.equal(stages[stages.length - 1], "execution_finished");
});
