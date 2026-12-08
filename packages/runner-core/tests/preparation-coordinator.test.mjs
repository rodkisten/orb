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
