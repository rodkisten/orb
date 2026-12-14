import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openQueue } from "../src/queue.mjs";
import { submitExecutionBatch } from "../src/execution-batch.mjs";

const repository = "rodkisten/orb";
const sha = "a".repeat(40);

function input() {
  return {
    repository,
    sha,
    operationId: "manifest-001",
    jobs: [
      { name: "first", task: "test" },
      { name: "second", task: "typecheck" },
    ],
  };
}

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "orb-manifest-"));
  const filename = join(dir, "jobs.sqlite");
  const queue = openQueue(filename, [repository]);

  t.after(() => {
    queue.close();
    rmSync(dir, { recursive: true, force: true });
  });

  return { queue, filename };
}

test("persists complete batch identity", (t) => {
  const { queue } = fixture(t);

  const first = submitExecutionBatch(queue, input());
  const second = submitExecutionBatch(queue, input());

  assert.deepEqual(first, second);
});

test("rejects appended jobs under the same operation", (t) => {
  const { queue } = fixture(t);

  submitExecutionBatch(queue, input());

  const changed = input();
  changed.jobs.push({ name: "third", task: "test" });

  assert.throws(() => submitExecutionBatch(queue, changed), {
    code: "IDEMPOTENCY_CONFLICT",
  });
});

test("rejects removed jobs under the same operation", (t) => {
  const { queue } = fixture(t);

  submitExecutionBatch(queue, input());

  const changed = input();
  changed.jobs.pop();

  assert.throws(() => submitExecutionBatch(queue, changed), {
    code: "IDEMPOTENCY_CONFLICT",
  });
});

test("rejects changed commit identity", (t) => {
  const { queue } = fixture(t);

  submitExecutionBatch(queue, input());

  assert.throws(
    () =>
      submitExecutionBatch(queue, {
        ...input(),
        sha: "b".repeat(40),
      }),
    { code: "IDEMPOTENCY_CONFLICT" },
  );
});

test("rejects changed job task", (t) => {
  const { queue } = fixture(t);

  submitExecutionBatch(queue, input());

  const changed = input();
  changed.jobs[0].task = "typecheck";

  assert.throws(() => submitExecutionBatch(queue, changed), {
    code: "IDEMPOTENCY_CONFLICT",
  });
});

test("accepts equivalent reordered manifests", (t) => {
  const { queue } = fixture(t);

  const first = submitExecutionBatch(queue, input());

  const changed = input();
  changed.jobs.reverse();

  assert.deepEqual(submitExecutionBatch(queue, changed), first);
});

test("persists identity across database connections", (t) => {
  const { queue, filename } = fixture(t);

  const first = submitExecutionBatch(queue, input());

  const second = openQueue(filename, [repository]);

  try {
    assert.deepEqual(submitExecutionBatch(second, input()), first);
  } finally {
    second.close();
  }
});

test("allows replay while draining without new jobs", (t) => {
  const { queue } = fixture(t);

  const first = submitExecutionBatch(queue, input());

  queue.setDraining(true);

  assert.deepEqual(submitExecutionBatch(queue, input()), first);

  assert.equal(queue.admissionStatus().queued, 2);
});

test("rolls back manifest and jobs after invalid task", (t) => {
  const { queue } = fixture(t);

  const invalid = input();
  invalid.jobs[1].task = "unsupported-task";

  assert.throws(() => submitExecutionBatch(queue, invalid));

  assert.equal(queue.admissionStatus().queued, 0);

  assert.equal(submitExecutionBatch(queue, input()).jobs.length, 2);
});
