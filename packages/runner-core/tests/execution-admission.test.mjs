import { test } from "node:test";
import assert from "node:assert/strict";

import { createExecutionAdmission } from "../src/execution-admission.mjs";

test("bounds global execution capacity", () => {
  const gate = createExecutionAdmission({
    capacity: 2,
  });

  const first = gate.tryAcquire();
  const second = gate.tryAcquire();

  assert.equal(typeof first, "function");
  assert.equal(typeof second, "function");
  assert.equal(gate.tryAcquire(), null);
  assert.equal(gate.status().active, 2);

  first();
  second();

  assert.equal(gate.status().active, 0);
});

test("rejects invalid configuration", () => {
  for (const capacity of [0, -1, 5, 1.5]) {
    assert.throws(
      () => createExecutionAdmission({ capacity }),
      /Invalid execution capacity/,
    );
  }

  assert.throws(
    () => createExecutionAdmission({ maxPending: 0 }),
    /Invalid pending capacity/,
  );
});

test("release is idempotent", () => {
  const gate = createExecutionAdmission();
  const release = gate.tryAcquire();

  assert.equal(release(), true);
  assert.equal(release(), false);
  assert.equal(gate.status().active, 0);
});

test("interactive waiters receive released capacity", async () => {
  const gate = createExecutionAdmission({
    capacity: 1,
  });

  const worker = gate.tryAcquire();
  const waiting = gate.acquire();

  assert.equal(gate.status().pending, 1);
  assert.equal(gate.tryAcquire(), null);

  worker();

  const session = await waiting;

  assert.equal(gate.status().active, 1);
  assert.equal(gate.tryAcquire(), null);

  session();

  assert.equal(gate.status().active, 0);
});

test("queued sessions are admitted in FIFO order", async () => {
  const gate = createExecutionAdmission({
    capacity: 1,
  });

  const initial = gate.tryAcquire();
  const order = [];

  const first = gate.run(async () => {
    order.push(1);
  });

  const second = gate.run(async () => {
    order.push(2);
  });

  initial();

  await Promise.all([first, second]);

  assert.deepEqual(order, [1, 2]);
});

test("pending admission is bounded", async () => {
  const gate = createExecutionAdmission({
    capacity: 1,
    maxPending: 1,
  });

  const release = gate.tryAcquire();
  const waiting = gate.acquire();

  await assert.rejects(gate.acquire(), /Execution admission queue full/);

  release();

  (await waiting)();
});

test("queued cancellation removes the waiter", async () => {
  const gate = createExecutionAdmission({
    capacity: 1,
  });

  const release = gate.tryAcquire();
  const controller = new AbortController();

  const waiting = gate.acquire({
    signal: controller.signal,
  });

  controller.abort();

  await assert.rejects(waiting, {
    name: "AbortError",
  });

  assert.equal(gate.status().pending, 0);

  release();

  assert.equal(gate.status().active, 0);
});

test("pre-aborted commands never acquire capacity", async () => {
  const gate = createExecutionAdmission();
  const controller = new AbortController();

  controller.abort();

  await assert.rejects(gate.acquire({ signal: controller.signal }), {
    name: "AbortError",
  });

  assert.equal(gate.status().active, 0);
});

test("execution exceptions release capacity", async () => {
  const gate = createExecutionAdmission();

  await assert.rejects(
    gate.run(async () => {
      throw new Error("Command failed");
    }),
    /Command failed/,
  );

  assert.equal(gate.status().active, 0);
});

test("worker exceptions release capacity", async () => {
  const gate = createExecutionAdmission();

  await assert.rejects(
    gate.tryRun(async () => {
      throw new Error("Worker failed");
    }),
    /Worker failed/,
  );

  assert.equal(gate.status().active, 0);
});

test("unavailable worker slots do not invoke tasks", async () => {
  const gate = createExecutionAdmission({
    capacity: 1,
  });

  const release = gate.tryAcquire();

  let invoked = false;

  const result = await gate.tryRun(() => {
    invoked = true;
  });

  assert.equal(result, false);
  assert.equal(invoked, false);

  release();
});

test("stop rejects pending and future acquisitions", async () => {
  const gate = createExecutionAdmission({
    capacity: 1,
  });

  const release = gate.tryAcquire();
  const waiting = gate.acquire();

  gate.stop();

  await assert.rejects(waiting, /Execution admission stopped/);

  await assert.rejects(gate.acquire(), /Execution admission stopped/);

  assert.equal(gate.tryAcquire(), null);

  release();

  await gate.idle();
});

test("idle waits until active work completes", async () => {
  const gate = createExecutionAdmission();
  const release = gate.tryAcquire();

  let finished = false;

  const waiting = gate.idle().then(() => {
    finished = true;
  });

  await Promise.resolve();

  assert.equal(finished, false);

  release();

  await waiting;

  assert.equal(finished, true);
});

test("mixed workers and sessions never exceed capacity", async () => {
  const gate = createExecutionAdmission({
    capacity: 2,
  });

  let running = 0;
  let peak = 0;

  const task = async () => {
    running++;
    peak = Math.max(peak, running);

    await new Promise(setImmediate);

    running--;
  };

  await Promise.all([
    gate.tryRun(task),
    gate.tryRun(task),
    ...Array.from({ length: 10 }, () => gate.run(task)),
  ]);

  assert.equal(peak, 2);
  assert.equal(gate.status().active, 0);
  assert.equal(gate.status().pending, 0);
});
