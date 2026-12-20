import test from "node:test";
import assert from "node:assert/strict";

import { createAsyncRegistry } from "./async-registry.mjs";

import { normalizeDomContract } from "./dom-contract.mjs";

function fixture(tweet = 0) {
  return normalizeDomContract({
    main: 1,
    article: 8,
    tweet,
  });
}

test("in-flight batch consumes its observation weight", async (t) => {
  const registry = createAsyncRegistry(":memory:", {
    maxPending: 4,
    domBatchSize: 4,
  });

  t.after(() => registry.close());

  for (let i = 0; i < 4; i++) {
    registry.observeDom(fixture());
  }

  assert.equal(registry.health().pending, 4);
  assert.equal(registry.health().pendingMessages, 1);

  registry.observeDom(fixture(1));

  assert.equal(registry.health().dropped, 1);

  const summary = await registry.domSummary();

  assert.equal(summary.observations, 4);
});

test("explicit batch cannot exceed queue capacity", async (t) => {
  const registry = createAsyncRegistry(":memory:", {
    maxPending: 4,
  });

  t.after(() => registry.close());

  const result = await registry.observeDomBatch(
    Array.from({ length: 5 }, () => fixture()),
  );

  assert.equal(result, null);
  assert.equal(registry.health().dropped, 5);
  assert.equal(registry.health().pending, 0);
});

test("multiple pending batches share a weighted limit", async (t) => {
  const registry = createAsyncRegistry(":memory:", {
    maxPending: 8,
    domBatchSize: 4,
  });

  t.after(() => registry.close());

  for (let i = 0; i < 100; i++) {
    registry.observeDom(fixture(i % 2));
  }

  assert.equal(registry.health().pending, 8);
  assert.equal(registry.health().pendingMessages, 2);
  assert.equal(registry.health().dropped, 92);

  const summary = await registry.domSummary();

  assert.equal(summary.observations, 8);
});

test("control reserve remains available at weighted saturation", async (t) => {
  const registry = createAsyncRegistry(":memory:", {
    maxPending: 4,
    domBatchSize: 4,
  });

  t.after(() => registry.close());

  for (let i = 0; i < 4; i++) {
    registry.observeDom(fixture());
  }

  const result = await registry.domSummary();

  assert.equal(result.observations, 4);
  assert.equal(registry.health().pending, 0);
});

test("queue capacity is released after acknowledgement", async (t) => {
  const registry = createAsyncRegistry(":memory:", {
    maxPending: 4,
    domBatchSize: 4,
  });

  t.after(() => registry.close());

  for (let i = 0; i < 4; i++) {
    registry.observeDom(fixture());
  }

  await registry.domSummary();

  assert.equal(registry.health().pending, 0);

  registry.observeDom(fixture(1));

  const summary = await registry.domSummary();

  assert.equal(summary.observations, 5);
  assert.equal(registry.health().dropped, 0);
});
