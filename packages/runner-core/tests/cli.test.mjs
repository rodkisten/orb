import test from "node:test";
import assert from "node:assert/strict";
import { createExecutionPlan } from "../src/index.mjs";
import { openQueue } from "../src/queue.mjs";
import { containerArguments } from "../src/executor.mjs";

const input = {
  repository: "rodkisten/orb",
  sha: "a".repeat(40),
};
const scope = ["rodkisten/orb"];

test("Git and GH accept CLI arguments in isolated Runner", () => {
  for (const task of ["git", "gh"]) {
    const args = ["--version"];
    const plan = createExecutionPlan(
      { ...input, task, args },
      scope,
    );

    assert.deepEqual(plan.argv, [task, ...args]);

    const docker = containerArguments(
      plan,
      "sha256:" + "b".repeat(64),
      "orb-run-abc",
    );

    assert.ok(docker.includes("--network=none"));
    assert.ok(docker.includes("--read-only"));
    assert.deepEqual(docker.slice(-2), [task, ...args]);
  }
  assert.throws(() =>
    createExecutionPlan(
      { ...input, task: "bash", args: [] },
      scope,
    ),
  );
});

test("CLI arguments survive durable queue and idempotency", () => {
  const queue = openQueue(":memory:", scope);
  try {
    const job = {
      ...input,
      task: "git",
      args: ["log", "--format=%s"],
      idempotencyKey: "c".repeat(64),
    };

    const id = queue.enqueue(job);
    assert.equal(queue.enqueue(job), id);
    assert.throws(() =>
      queue.enqueue({ ...job, args: ["status"] }),
    );
    assert.deepEqual(
      JSON.parse(queue.claim().cli_args),
      job.args,
    );
  } finally {
    queue.close();
  }
});
