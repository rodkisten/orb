import test from "node:test";
import assert from "node:assert/strict";
import { createAsyncRegistry } from "./async-registry.mjs";
import { sanitizePersistentContract } from "./persistence-policy.mjs";

const fixture = {
  operation: "HomeTimeline",
  queryId: "synthetic",
  endpoint: "https://x.com/i/api/graphql/synthetic/HomeTimeline",
  method: "GET",
  variables: ["count", "private_dynamic_key"],
  features: ["unknown_dynamic_feature"],
};

test("durable policy drops unknown keys", () => {
  const result = sanitizePersistentContract(fixture);
  assert.deepEqual(result.variables, ["count"]);
  assert.deepEqual(result.features, []);
});

test("durable policy rejects unknown operations", () => {
  assert.equal(
    sanitizePersistentContract({
      ...fixture,
      operation: "PrivateDynamicOperation",
      endpoint: "https://x.com/i/api/graphql/synthetic/PrivateDynamicOperation",
    }),
    null,
  );
});

test("worker persists sanitized metadata in FIFO order", async () => {
  const registry = createAsyncRegistry(":memory:");

  try {
    registry.observe(fixture);
    registry.observe(fixture);

    const page = await registry.page();

    assert.equal(page.entries.length, 1);
    assert.equal(page.entries[0].observations, 2);

    assert.doesNotMatch(
      JSON.stringify(page),
      /private_dynamic_key|unknown_dynamic_feature/,
    );
  } finally {
    await registry.close();
  }
});

test("queue enforces bounded backpressure", async () => {
  const registry = createAsyncRegistry(":memory:", {
    maxPending: 4,
  });

  try {
    for (let i = 0; i < 1000; i++) {
      registry.observe(fixture);
    }

    assert.ok(registry.health().pending <= 4);
    assert.equal(registry.health().dropped, 996);
  } finally {
    await registry.close();
  }
});

test("closing drains queued writes and terminates worker", async () => {
  const registry = createAsyncRegistry(":memory:");
  registry.observe(fixture);
  await registry.close();

  assert.equal(registry.health().state, "closed");
  assert.equal(registry.health().pending, 0);
});

test("invalid queue limits are rejected", () => {
  assert.throws(() =>
    createAsyncRegistry(":memory:", {
      maxPending: 0,
    }),
  );
});
