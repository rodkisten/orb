import assert from "node:assert/strict";
import test from "node:test";
import {
  captureRemainingMs,
  createCaptureTrace,
} from "./session-mosaico-capture-trace.mjs";

test("global deadline reserves finalization time", () => {
  assert.equal(captureRemainingMs(85000, 120000, 20000), 60000);
});

test("lease reserve is authoritative", () => {
  assert.equal(captureRemainingMs(85000, 40000, 20000), 5000);
});

test("expired budget is never negative", () => {
  assert.equal(captureRemainingMs(10000, 10000, 20000), 0);
});

test("trace preserves result and excludes private fields", async () => {
  const events = [];
  const trace = createCaptureTrace({ emit: (e) => events.push(e) });
  const value = { code: "OK", secret: "private-fixture" };

  assert.equal(await trace.phase("persist", async () => value), value);
  assert.equal(events.length, 1);
  assert.equal(events[0].outcome, "OK");
  assert.equal(JSON.stringify(events).includes("private-fixture"), false);
});

test("trace preserves errors and redacts messages", async () => {
  const events = [];
  const trace = createCaptureTrace({ emit: (e) => events.push(e) });
  const error = new Error("private-fixture");

  await assert.rejects(
    trace.phase("navigation", async () => {
      throw error;
    }),
    (e) => e === error,
  );
  assert.equal(events[0].outcome, "ERROR");
  assert.equal(JSON.stringify(events).includes("private-fixture"), false);
});

test("telemetry failure does not alter result", async () => {
  const trace = createCaptureTrace({
    emit() {
      throw new Error("unavailable");
    },
  });

  assert.equal(await trace.phase("persist", async () => 42), 42);
});
