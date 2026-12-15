import { test } from "node:test";
import assert from "node:assert/strict";

import { createSessionLifecycle } from "../src/session-lifecycle.mjs";

import { createExecutionAdmission } from "../src/execution-admission.mjs";

function fixture(t, overrides = {}) {
  const calls = [];

  const admission = createExecutionAdmission();

  const manager = {
    collect() {
      calls.push("collect");
      return { closed: [] };
    },
    stop() {
      calls.push("stop");
    },
    async shutdown() {
      calls.push("shutdown");
    },
    pendingOperations: 0,
  };

  const registry = {
    list: () => [],
    recoverInterrupted() {
      calls.push("recover");
    },
  };

  const lifecycle = createSessionLifecycle({
    manager,
    registry,
    admission,
    confirmOrphanCleanup: async () => true,
    maintain: async () => {
      calls.push("maintain");
    },
    ...overrides,
  });

  t.after(() => lifecycle.stop());

  return {
    lifecycle,
    manager,
    registry,
    admission,
    calls,
  };
}

test("startup collects expired sessions", async (t) => {
  const f = fixture(t);

  const result = await f.lifecycle.start();

  assert.equal(result.interrupted, 0);
  assert.deepEqual(f.calls, ["collect"]);
});

test("startup is idempotent", async (t) => {
  const f = fixture(t);

  await Promise.all([f.lifecycle.start(), f.lifecycle.start()]);

  assert.deepEqual(f.calls, ["collect"]);
});

test("interrupted sessions require confirmed cleanup", async (t) => {
  const f = fixture(t, {
    confirmOrphanCleanup: async () => false,
  });

  f.registry.list = () => [{ id: "session", state: "busy" }];

  await assert.rejects(
    f.lifecycle.start(),
    /Session orphan cleanup unconfirmed/,
  );

  assert.deepEqual(f.calls, []);
});

test("recovery runs only after cleanup confirmation", async (t) => {
  const f = fixture(t);

  f.registry.list = () => [
    { id: "session", state: "busy" },
    { id: "other", state: "ready" },
  ];

  const result = await f.lifecycle.start();

  assert.equal(result.interrupted, 1);

  assert.deepEqual(f.calls, ["recover", "collect"]);
});

test("maintenance runs when execution is idle", async (t) => {
  const f = fixture(t);

  assert.equal(await f.lifecycle.tick(), true);

  assert.deepEqual(f.calls, ["collect", "maintain"]);
});

test("maintenance skips active execution", async (t) => {
  const f = fixture(t);

  const release = f.admission.tryAcquire();

  try {
    assert.equal(await f.lifecycle.tick(), false);
    assert.deepEqual(f.calls, []);
  } finally {
    release();
  }
});

test("maintenance skips checkpoint publication", async (t) => {
  const f = fixture(t);

  f.manager.pendingOperations = 1;

  assert.equal(await f.lifecycle.tick(), false);
  assert.deepEqual(f.calls, []);
});

test("maintenance does not overlap itself", async (t) => {
  let finish;
  let count = 0;

  const f = fixture(t, {
    maintain: () => {
      count++;

      return new Promise((resolve) => {
        finish = resolve;
      });
    },
  });

  const first = f.lifecycle.tick();
  const second = f.lifecycle.tick();

  await new Promise(setImmediate);

  assert.equal(count, 1);

  finish();

  await Promise.all([first, second]);
});

test("shutdown waits for pending maintenance", async (t) => {
  let finish;

  const f = fixture(t, {
    maintain: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });

  const pending = f.lifecycle.tick();

  await new Promise(setImmediate);

  let stopped = false;

  const shutdown = f.lifecycle.stop().then(() => {
    stopped = true;
  });

  await Promise.resolve();

  assert.equal(stopped, false);

  finish();

  await pending;
  await shutdown;

  assert.equal(stopped, true);
  assert.ok(f.calls.includes("shutdown"));
});

test("shutdown prevents future maintenance", async (t) => {
  const f = fixture(t);

  await f.lifecycle.stop();

  assert.equal(f.lifecycle.tick(), undefined);

  await assert.rejects(f.lifecycle.start(), /Session lifecycle stopped/);
});
