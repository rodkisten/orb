import test from "node:test";
import assert from "node:assert/strict";
import { selectExecutionMode } from "../src/execution-mode.mjs";

test("fast mode requires explicit trusted revision and available persistent executor", () => {
  const plan = { task: "typecheck" };
  const options = {
    requestedMode: "fast",
    trustedRevision: true,
    persistentAvailable: true,
  };
  assert.equal(selectExecutionMode(plan), "isolated");
  assert.equal(selectExecutionMode(plan, options), "fast");
  assert.equal(
    selectExecutionMode(plan, { ...options, trustedRevision: false }),
    "isolated",
  );
  assert.equal(
    selectExecutionMode(plan, { ...options, persistentAvailable: false }),
    "isolated",
  );
  assert.equal(selectExecutionMode({ task: "build" }, options), "isolated");
  assert.equal(
    selectExecutionMode(plan, { ...options, requestedMode: "clean" }),
    "clean",
  );
  assert.throws(() => selectExecutionMode(plan, { requestedMode: "unknown" }));
});
