import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import { createSessionHostBridge } from "./session-host-bridge.mjs";

import { ProtocolError } from "./session-protocol.mjs";

function fixture() {
  const calls = [];

  const dispatch = createSessionHostBridge({
    client: {
      async request(operation, params) {
        calls.push({ operation, params });
        return { accepted: true };
      },
    },
  });

  return { calls, dispatch };
}

test("forwards allowed session operations", async () => {
  const { dispatch, calls } = fixture();

  const result = await dispatch({
    operation: "session.create",
  });

  assert.equal(result.ok, true);

  assert.deepEqual(calls, [
    {
      operation: "session.create",
      params: {},
    },
  ]);
});

test("rejects arbitrary operations", async () => {
  const { dispatch, calls } = fixture();

  const result = await dispatch({
    operation: "evaluate",
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "INVALID_REQUEST");
  assert.equal(calls.length, 0);
});

test("rejects invalid session identifiers", async () => {
  const { dispatch, calls } = fixture();

  const result = await dispatch({
    operation: "session.status",
    params: {
      sessionId: "invalid",
    },
  });

  assert.equal(result.ok, false);
  assert.equal(calls.length, 0);
});

test("rejects raw selectors on remote bridge", async () => {
  const { dispatch, calls } = fixture();

  const result = await dispatch({
    operation: "session.run",
    params: {
      sessionId: randomUUID(),
      action: "click",
      selector: "button",
    },
  });

  assert.equal(result.ok, false);
  assert.equal(calls.length, 0);
});

test("forwards valid semantic references", async () => {
  const { dispatch, calls } = fixture();

  const params = {
    sessionId: randomUUID(),
    action: "click",
    ref: "e1",
    token: randomUUID(),
  };

  const result = await dispatch({
    operation: "session.run",
    params,
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls[0].params, params);
});

test("preserves safe protocol error codes", async () => {
  const dispatch = createSessionHostBridge({
    client: {
      async request() {
        throw new ProtocolError("STALE_REFERENCE", "private internal details");
      },
    },
  });

  const result = await dispatch({
    operation: "health",
  });

  assert.equal(result.ok, false);
  assert.equal(result.error.code, "STALE_REFERENCE");

  assert.equal(JSON.stringify(result).includes("private"), false);
});

test("does not leak internal transport errors", async () => {
  const dispatch = createSessionHostBridge({
    client: {
      async request() {
        throw new Error("/private/internal/path");
      },
    },
  });

  const result = await dispatch({
    operation: "health",
  });

  assert.equal(result.ok, false);

  assert.equal(result.error.code, "SERVICE_UNAVAILABLE");

  assert.equal(JSON.stringify(result).includes("/private"), false);
});
