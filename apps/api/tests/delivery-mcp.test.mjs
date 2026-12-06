import test from "node:test";
import assert from "node:assert/strict";
import {
  deliveryError,
  deliveryStatusSchema,
  registerDelivery,
} from "../src/mcp/delivery.ts";

test("registers the three delivery tools exactly once", () => {
  const tools = new Map();

  registerDelivery(
    {
      registerTool(name, config, handler) {
        assert.equal(tools.has(name), false);
        tools.set(name, { config, handler });
      },
    },
    {},
  );

  assert.deepEqual(
    [...tools.keys()],
    ["delivery_start", "delivery_resume", "delivery_status"],
  );

  assert.equal(
    tools.get("delivery_status").config.annotations.readOnlyHint,
    true,
  );
});

test("all delivery tools reject malformed inputs", async () => {
  const handlers = [];

  registerDelivery(
    {
      registerTool(name, config, handler) {
        handlers.push(handler);
      },
    },
    {},
  );

  for (const handler of handlers) {
    const response = await handler({});

    assert.equal(response.isError, true);
    assert.equal(
      JSON.parse(response.content[0].text).error,
      "INVALID_DELIVERY_INPUT",
    );
  }
});

test("status rejects external mutation parameters", () => {
  const valid = {
    repository: "rodkisten/orb",
    operationId: "delivery-test-001",
  };

  assert.equal(deliveryStatusSchema.safeParse(valid).success, true);

  for (const extra of [
    { state: "succeeded" },
    { commitSha: "a".repeat(40) },
    { leaseToken: "secret" },
  ]) {
    assert.equal(
      deliveryStatusSchema.safeParse({
        ...valid,
        ...extra,
      }).success,
      false,
    );
  }
});

test("public delivery errors never expose arbitrary exceptions", () => {
  assert.equal(
    deliveryError(new Error("DELIVERY_OPERATION_CONFLICT")),
    "DELIVERY_OPERATION_CONFLICT",
  );

  assert.equal(
    deliveryError(new Error("database error with credentials")),
    "DELIVERY_UNAVAILABLE",
  );

  assert.equal(
    deliveryError(new Error("DELIVERY_FAILURE secret")),
    "DELIVERY_UNAVAILABLE",
  );
});
