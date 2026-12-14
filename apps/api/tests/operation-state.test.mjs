import test from "node:test";
import assert from "node:assert/strict";

import {
  assertOperationTransition,
  assertOperationIdentity,
  assertLeaseDuration,
  isOperationTerminal,
} from "../src/mcp/operation-state.ts";

test("supports the operation lifecycle", () => {
  assertOperationTransition("queued", "running");
  assertOperationTransition("running", "paused");
  assertOperationTransition("paused", "queued");
  assertOperationTransition("running", "succeeded");
});

test("cannot skip execution", () => {
  assert.throws(
    () => assertOperationTransition("queued", "succeeded"),
    /OPERATION_INVALID_TRANSITION/,
  );
});

test("successful operations cannot reopen", () => {
  assert.throws(
    () => assertOperationTransition("succeeded", "queued"),
    /OPERATION_INVALID_TRANSITION/,
  );
});

test("cancelled operations cannot reopen", () => {
  assert.throws(
    () => assertOperationTransition("cancelled", "running"),
    /OPERATION_INVALID_TRANSITION/,
  );
});

test("blocked operations are not terminal", () => {
  assert.equal(isOperationTerminal("blocked"), false);
  assert.equal(isOperationTerminal("running"), false);
  assert.equal(isOperationTerminal("succeeded"), true);
});

test("validates repository and operation identity", () => {
  assertOperationIdentity("rodkisten/orb", "op-123");

  for (const id of ["", "../bad", "a".repeat(129)]) {
    assert.throws(
      () => assertOperationIdentity("rodkisten/orb", id),
      /OPERATION_INVALID_IDENTITY/,
    );
  }
});

test("bounds lease duration", () => {
  assertLeaseDuration(1000);
  assertLeaseDuration(600000);

  for (const value of [0, -1, NaN, 600001, 1000.5]) {
    assert.throws(() => assertLeaseDuration(value), /OPERATION_INVALID_LEASE/);
  }
});
