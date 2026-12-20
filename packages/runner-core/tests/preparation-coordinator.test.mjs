import test from "node:test";
import assert from "node:assert/strict";
import { createPreparationCoordinator } from "../src/preparation-coordinator.mjs";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

test("preparation coordinator coalesces the same immutable commit", async () => {
  const gate = deferred();
  let calls = 0;
  const coordinator = createPreparationCoordinator(async () => {
    calls++;
    await gate.promise;
    return "ready";
  });
  const input = { repository: "rodkisten/orb", sha: "a".repeat(40) };
  const first = coordinator.run(input);
  const second = coordinator.run(input);
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(coordinator.pendingCount, 1);
  gate.resolve();
  assert.deepEqual(await Promise.all([first, second]), ["ready", "ready"]);
  assert.equal(coordinator.pendingCount, 0);
});

test("canceling one waiter does not cancel shared preparation", async () => {
  const gate = deferred();
  let preparationSignal;
  const coordinator = createPreparationCoordinator(async (_input, signal) => {
    preparationSignal = signal;
    await gate.promise;
    return "ready";
  });
  const input = { repository: "rodkisten/orb", sha: "b".repeat(40) };
  const controller = new AbortController();
  const canceled = coordinator.run(input, controller.signal);
  const survivor = coordinator.run(input);
  controller.abort();
  await assert.rejects(canceled, { name: "AbortError" });
  assert.equal(preparationSignal.aborted, false);
  gate.resolve();
  assert.equal(await survivor, "ready");
});

test("stopping coordinator aborts shared preparations", async () => {
  const coordinator = createPreparationCoordinator(
    (_input, signal) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")), {
          once: true,
        });
      }),
  );
  const pending = coordinator.run({
    repository: "rodkisten/orb",
    sha: "c".repeat(40),
  });
  await Promise.resolve();
  coordinator.stop();
  await assert.rejects(pending, /aborted/);
});

test("different immutable commits prepare independently", async () => {
  let calls = 0;
  const coordinator = createPreparationCoordinator(async ({ sha }) => {
    calls++;
    return sha;
  });
  const [first, second] = await Promise.all([
    coordinator.run({ repository: "rodkisten/orb", sha: "d".repeat(40) }),
    coordinator.run({ repository: "rodkisten/orb", sha: "e".repeat(40) }),
  ]);
  assert.equal(calls, 2);
  assert.equal(first, "d".repeat(40));
  assert.equal(second, "e".repeat(40));
});

test("last waiter waits for preparation cleanup", async () => {
  const cleanup = deferred();
  const started = deferred();
  const controller = new AbortController();
  let preparationSignal;
  let settled = false;

  const coordinator = createPreparationCoordinator(async (_input, signal) => {
    preparationSignal = signal;
    started.resolve();
    await cleanup.promise;
    signal.throwIfAborted();
  });

  const pending = coordinator.run(
    { repository: "rodkisten/orb", sha: "f".repeat(40) },
    controller.signal,
  );

  const observed = pending.finally(() => {
    settled = true;
  });

  const rejected = assert.rejects(observed, { name: "AbortError" });

  await started.promise;
  controller.abort();
  await Promise.resolve();

  assert.equal(preparationSignal.aborted, true);
  assert.equal(settled, false);
  assert.equal(coordinator.pendingCount, 1);

  cleanup.resolve();
  await rejected;

  assert.equal(coordinator.pendingCount, 0);
});

test("preparation deadline aborts the shared operation", async () => {
  const coordinator = createPreparationCoordinator(
    async (_input, signal) => {
      await new Promise((resolve) => {
        signal.addEventListener("abort", resolve, {
          once: true,
        });
      });
      signal.throwIfAborted();
    },
    { timeoutMs: 20 },
  );

  // Keep the event loop alive for the unref-ed deadline.
  const keepAlive = setInterval(() => {}, 1000);

  try {
    await assert.rejects(
      coordinator.run({
        repository: "rodkisten/orb",
        sha: "a".repeat(40),
      }),
      { name: "TimeoutError" },
    );

    assert.equal(coordinator.pendingCount, 0);
  } finally {
    clearInterval(keepAlive);
    await coordinator.stop();
  }
});

test("shutdown waits for preparation cleanup", async () => {
  const cleanup = deferred();
  const started = deferred();
  let stopped = false;

  const coordinator = createPreparationCoordinator(async (_input, signal) => {
    started.resolve();
    await cleanup.promise;
    signal.throwIfAborted();
  });

  const pending = coordinator.run({
    repository: "rodkisten/orb",
    sha: "b".repeat(40),
  });

  const rejected = assert.rejects(pending, { name: "AbortError" });

  await started.promise;

  const shutdown = coordinator.stop().then(() => {
    stopped = true;
  });

  await Promise.resolve();

  assert.equal(stopped, false);
  assert.equal(coordinator.pendingCount, 1);

  cleanup.resolve();

  await Promise.all([shutdown, rejected]);

  assert.equal(stopped, true);
  assert.equal(coordinator.pendingCount, 0);
});

test("already canceled waiter does not start preparation", async () => {
  let calls = 0;
  const controller = new AbortController();

  controller.abort();

  const coordinator = createPreparationCoordinator(async () => {
    calls++;
  });

  await assert.rejects(
    coordinator.run(
      { repository: "rodkisten/orb", sha: "c".repeat(40) },
      controller.signal,
    ),
    { name: "AbortError" },
  );

  assert.equal(calls, 0);
  assert.equal(coordinator.pendingCount, 0);
});
