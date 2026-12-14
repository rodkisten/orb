import assert from "node:assert/strict";
import test from "node:test";

import {
  registerOperations,
  operationError,
  operationIdentitySchema,
  operationStartSchema,
  operationWaitSchema,
  operationHistorySchema,
  operationEventsSchema,
} from "../src/mcp/operations.ts";

const identity = {
  repository: "rodkisten/orb",
  operationId: "operation-123",
};

function registry(env = {}) {
  const tools = new Map();

  registerOperations(
    {
      registerTool(name, config, handler) {
        assert.equal(tools.has(name), false);
        tools.set(name, { config, handler });
      },
    },
    env,
  );

  return tools;
}

test("registers exactly ten operation tools", () => {
  const tools = registry();

  assert.deepEqual(
    [...tools.keys()].sort(),
    [
      "operation_start",
      "operation_status",
      "operation_wait",
      "operation_resume",
      "operation_pause",
      "operation_cancel",
      "operation_retry",
      "operation_history",
      "operation_evidence",
      "operation_events",
    ].sort(),
  );
});

test("all tools reject malformed input", async () => {
  for (const tool of registry().values()) {
    const result = await tool.handler({});
    assert.equal(result.isError, true);
    assert.match(JSON.stringify(result), /OPERATION_INVALID_INPUT/);
  }
});

test("operation identity accepts valid scoped input", () => {
  assert.equal(operationIdentitySchema.safeParse(identity).success, true);
});

test("operation identity rejects unsafe identifiers", () => {
  assert.equal(
    operationIdentitySchema.safeParse({
      ...identity,
      operationId: "../../unsafe",
    }).success,
    false,
  );
});

test("status cannot receive execution overrides", () => {
  assert.equal(
    operationIdentitySchema.safeParse({
      ...identity,
      command: "arbitrary",
    }).success,
    false,
  );
});

test("start requires a valid handler kind", () => {
  assert.equal(
    operationStartSchema.safeParse({
      ...identity,
      kind: "runner.pipeline",
      input: {},
    }).success,
    true,
  );

  assert.equal(
    operationStartSchema.safeParse({
      ...identity,
      kind: "../unsafe",
      input: {},
    }).success,
    false,
  );
});

test("start rejects arbitrary top-level execution fields", () => {
  assert.equal(
    operationStartSchema.safeParse({
      ...identity,
      kind: "runner.pipeline",
      input: {},
      shell: "arbitrary",
    }).success,
    false,
  );
});

test("wait is bounded", () => {
  assert.equal(operationWaitSchema.parse(identity).timeoutMs, 10000);

  assert.equal(
    operationWaitSchema.safeParse({
      ...identity,
      timeoutMs: 60000,
    }).success,
    false,
  );
});

test("history is bounded and repository scoped", () => {
  assert.equal(
    operationHistorySchema.parse({
      repository: identity.repository,
    }).limit,
    50,
  );

  assert.equal(
    operationHistorySchema.safeParse({
      repository: identity.repository,
      limit: 101,
    }).success,
    false,
  );
});

test("event cursor is bounded", () => {
  assert.equal(operationEventsSchema.parse(identity).after, 0);

  assert.equal(
    operationEventsSchema.safeParse({
      ...identity,
      after: -1,
    }).success,
    false,
  );
});

test("public errors never expose arbitrary exception messages", () => {
  assert.equal(
    operationError(new Error("private internal detail")),
    "OPERATION_UNAVAILABLE",
  );

  assert.equal(
    operationError(new Error("OPERATION_NOT_FOUND")),
    "OPERATION_NOT_FOUND",
  );
});
