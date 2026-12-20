import test from "node:test";
import assert from "node:assert/strict";
import {
  deliveryTransitions,
  isDeliveryState,
  isDeliveryTerminal,
  assertDeliveryTransition,
} from "../src/mcp/delivery-state.ts";

test("supports the complete delivery lifecycle", () => {
  const states = [
    "queued",
    "publishing",
    "published",
    "ci_pending",
    "ci_running",
    "ci_succeeded",
    "deploy_pending",
    "deploy_running",
    "verifying",
    "succeeded",
  ];

  for (let i = 1; i < states.length; i++) {
    assertDeliveryTransition(states[i - 1], states[i]);
  }
});

test("cannot skip publication", () => {
  assert.throws(
    () => assertDeliveryTransition("queued", "published"),
    /DELIVERY_INVALID_TRANSITION/,
  );
});

test("cannot skip deployment verification", () => {
  assert.throws(
    () => assertDeliveryTransition("deploy_running", "succeeded"),
    /DELIVERY_INVALID_TRANSITION/,
  );
});

test("terminal states cannot be reopened", () => {
  for (const state of ["succeeded", "failed", "canceled"]) {
    assert.equal(isDeliveryTerminal(state), true);
    assert.deepEqual(deliveryTransitions[state], []);
    assert.throws(() => assertDeliveryTransition(state, "queued"));
  }
});

test("unknown states never imply success", () => {
  assert.equal(isDeliveryState("unknown"), false);
  assert.equal(isDeliveryState(null), false);
  assert.equal(isDeliveryState("toString"), false);
});

test("CI-only deliveries can finish without deployment", () => {
  assertDeliveryTransition("ci_succeeded", "succeeded");
});

test("active delivery stages are not terminal", () => {
  for (const state of Object.keys(deliveryTransitions)) {
    if (!["succeeded", "failed", "canceled"].includes(state)) {
      assert.equal(isDeliveryTerminal(state), false);
    }
  }
});
