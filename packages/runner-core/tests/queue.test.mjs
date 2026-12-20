import test from "node:test";
import assert from "node:assert/strict";
import { openQueue } from "../src/queue.mjs";
import { openPreparedImages } from "../src/prepared-images.mjs";

test("claims once and enforces terminal transitions", () => {
  const q = openQueue(":memory:", ["rodkisten/orb"]);
  try {
    const id = q.enqueue({
      repository: "rodkisten/orb",
      sha: "a".repeat(40),
      task: "test",
    });
    assert.equal(q.claim().id, id);
    assert.equal(q.claim(), null);
    assert.equal(q.finish(id, { status: "succeeded" }), true);
    assert.equal(q.finish(id, { status: "failed" }), false);
    assert.equal(q.get(id).state, "succeeded");
  } finally {
    q.close();
  }
});

test("prepared image mapping cannot silently change", () => {
  const store = openPreparedImages(":memory:");
  try {
    const input = {
      repository: "rodkisten/orb",
      sha: "a".repeat(40),
      image: "orb@sha256:" + "b".repeat(64),
      lockDigest: "c".repeat(64),
    };
    assert.equal(store.register(input), true);
    assert.equal(
      store.register({ ...input, image: "orb@sha256:" + "d".repeat(64) }),
      false,
    );
    assert.equal(store.resolve(input.repository, input.sha), input.image);
    assert.throws(() => store.resolve(input.repository, "e".repeat(40)));
  } finally {
    store.close();
  }
});

test("recovery rejects open admission without mutating jobs", () => {
  const q = openQueue(":memory:", ["rodkisten/orb"]);

  try {
    const id = q.enqueue({
      repository: "rodkisten/orb",
      sha: "a".repeat(40),
      task: "test",
    });

    q.claim();

    const before = q.get(id);

    assert.throws(() => q.recoverInterrupted(), /blocked admission/);

    assert.deepEqual(q.get(id), before);
    assert.equal(q.admissionStatus().running, 1);
  } finally {
    q.close();
  }
});

test("recovery preserves queued and terminal jobs and idempotency", () => {
  const q = openQueue(":memory:", ["rodkisten/orb"]);

  try {
    const input = {
      repository: "rodkisten/orb",
      sha: "a".repeat(40),
      task: "test",
    };

    const terminal = q.enqueue(input);
    assert.equal(q.claim().id, terminal);
    q.finish(terminal, { status: "succeeded" });

    const keyed = {
      ...input,
      idempotencyKey: "b".repeat(64),
    };

    const interrupted = q.enqueue(keyed);
    assert.equal(q.claim().id, interrupted);

    const queued = q.enqueue(input);
    const terminalBefore = q.get(terminal);
    const queuedBefore = q.get(queued);

    q.setDraining(true);

    assert.equal(q.recoverInterrupted(), 1);
    assert.equal(q.recoverInterrupted(), 0);

    const recovered = q.get(interrupted);

    assert.equal(recovered.state, "failed");
    assert.ok(recovered.finished_at >= recovered.started_at);
    assert.deepEqual(JSON.parse(recovered.result), {
      status: "failed",
      reason: "worker_interrupted",
    });

    assert.deepEqual(q.get(terminal), terminalBefore);
    assert.deepEqual(q.get(queued), queuedBefore);
    assert.equal(q.enqueue(keyed), interrupted);

    const status = q.admissionStatus();

    assert.equal(status.draining, 1);
    assert.equal(status.running, 0);
    assert.equal(status.queued, 1);
  } finally {
    q.close();
  }
});
