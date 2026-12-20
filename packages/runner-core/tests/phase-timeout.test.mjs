import test from "node:test";
import assert from "node:assert/strict";
import {
  createPhaseScope,
  normalizePhaseTimeouts,
  DEFAULT_PHASE_TIMEOUTS,
} from "../src/phase-timeout.mjs";

test("normalizePhaseTimeouts applies defaults and rejects invalid bounds", () => {
  assert.deepEqual(normalizePhaseTimeouts(), DEFAULT_PHASE_TIMEOUTS);
  assert.equal(normalizePhaseTimeouts({ preparation: 1000 }).preparation, 1000);
  assert.throws(
    () => normalizePhaseTimeouts({ execution: 0 }),
    /Invalid timeout/,
  );
  assert.throws(
    () => normalizePhaseTimeouts({ admission: 3600001 }),
    /Invalid timeout/,
  );
});

test("phase scope resolves result on success and disposes timers", async () => {
  const scope = createPhaseScope(undefined, "execution", 1000);

  try {
    const value = await scope.run(async () => 42);

    assert.equal(value, 42);
    assert.equal(scope.timedOut, false);
  } finally {
    scope.dispose();
  }
});

test("phase scope aborts cooperatively on deadline with PHASE_TIMEOUT", async () => {
  const scope = createPhaseScope(undefined, "preparation", 20);

  try {
    await assert.rejects(
      scope.run(
        (signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            });
          }),
      ),
      (error) => {
        assert.equal(error.code, "PHASE_TIMEOUT");
        assert.equal(error.phase, "preparation");

        return true;
      },
    );
    assert.equal(scope.timedOut, true);
  } finally {
    scope.dispose();
  }
});

test("parent abort propagates and is distinguished from timeout", async () => {
  const parent = new AbortController();
  const scope = createPhaseScope(parent.signal, "execution", 1000);

  try {
    const running = scope.run(
      (signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
        }),
    );

    parent.abort(new Error("user canceled"));
    await assert.rejects(running, /user canceled/);
    assert.equal(scope.timedOut, false);
  } finally {
    scope.dispose();
  }
});
