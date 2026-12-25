import test from 'node:test';
import assert from 'node:assert/strict';

import { createAsyncRegistry } from './async-registry.mjs';

import { normalizeDomContract } from './dom-contract.mjs';

function fixture(tweet = 0) {
  return normalizeDomContract({
    main: 1,
    article: 8,
    statusLinks: 15,
    articleGroups: 13,
    tweet,
  });
}

test('automatic DOM batching preserves observation order', async (t) => {
  const registry = createAsyncRegistry(':memory:', {
    domBatchSize: 32,
    domFlushMs: 100,
  });

  t.after(() => registry.close());

  registry.observeDom(fixture());
  registry.observeDom(fixture(1));
  registry.observeDom(fixture());

  const summary = await registry.domSummary();

  assert.equal(summary.snapshots, 3);
  assert.equal(summary.observations, 3);
  assert.equal(registry.health().domBatches, 1);
});

test('reads flush buffered DOM observations', async (t) => {
  const registry = createAsyncRegistry(':memory:', {
    domFlushMs: 1000,
  });

  t.after(() => registry.close());

  registry.observeDom(fixture());

  assert.equal(registry.health().bufferedDom, 1);

  const summary = await registry.domSummary();

  assert.equal(summary.observations, 1);
  assert.equal(registry.health().bufferedDom, 0);
});

test('DOM buffer respects backpressure', async (t) => {
  const registry = createAsyncRegistry(':memory:', {
    maxPending: 4,
    domBatchSize: 32,
    domFlushMs: 1000,
  });

  t.after(() => registry.close());

  for (let i = 0; i < 100; i++) {
    registry.observeDom(fixture());
  }

  assert.equal(registry.health().pending, 4);
  assert.equal(registry.health().dropped, 96);

  const summary = await registry.domSummary();

  assert.equal(summary.observations, 4);
});

test('control lane allows reads during write saturation', async (t) => {
  const registry = createAsyncRegistry(':memory:', {
    maxPending: 1,
    domBatchSize: 1,
  });

  t.after(() => registry.close());

  registry.observeDom(fixture());

  const summary = await registry.domSummary();

  assert.equal(summary.observations, 1);
});

test('concurrent close calls share the shutdown promise', async () => {
  const registry = createAsyncRegistry(':memory:');

  registry.observeDom(fixture());

  const first = registry.close();
  const second = registry.close();

  assert.equal(first, second);

  await first;

  assert.equal(registry.health().state, 'closed');
  assert.equal(registry.health().pending, 0);
});

test('unavailable DOM inspections are rejected before buffering', async (t) => {
  const registry = createAsyncRegistry(':memory:');

  t.after(() => registry.close());

  registry.observeDom({ counts: {} });

  assert.equal(registry.health().rejected, 1);
  assert.equal(registry.health().bufferedDom, 0);
});
