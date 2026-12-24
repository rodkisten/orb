import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDomCaptureExecutor } from './session-mosaico-capture-executor.mjs';

import { createAuthorIdentityCache } from './session-mosaico-capture-author-cache.mjs';

function createAdapter(cache) {
  return {
    async inspect() {
      return {
        identityVerified: true,
        routeVerified: true,
      };
    },
    async snapshot() {
      return {
        rows: [{ id: '123' }],
      };
    },
    async scroll() {
      return { moved: false };
    },
    finalizeAuthors: cache.reconcile,
  };
}

test('executor reconciles authors discovered after snapshot', async () => {
  const cache = createAuthorIdentityCache();

  const executor = createDomCaptureExecutor({
    adapter: createAdapter(cache),
  });

  const result = await executor.run({
    budget: { maxPosts: 1 },
    onProgress() {
      cache.observe('123', '456');
    },
  });

  assert.equal(result.eligible, true);
  assert.equal(result.matched.length, 1);
  assert.equal(result.matched[0].authorId, '456');
});

test('executor omits conflicting late author evidence', async () => {
  const cache = createAuthorIdentityCache();

  const adapter = createAdapter(cache);

  adapter.snapshot = async () => ({
    rows: [{ id: '123', authorId: '456' }],
  });

  const executor = createDomCaptureExecutor({
    adapter,
  });

  const result = await executor.run({
    budget: { maxPosts: 1 },
    onProgress() {
      cache.observe('123', '789');
    },
  });

  assert.equal(result.eligible, true);
  assert.equal(result.matched.length, 1);
  assert.equal(result.matched[0].id, '123');
  assert.equal(result.matched[0].authorId, undefined);
});

test('executor does not finalize authors after account loss', async () => {
  const cache = createAuthorIdentityCache();
  const adapter = createAdapter(cache);

  let inspections = 0;
  let finalizations = 0;

  adapter.inspect = async () => ({
    identityVerified: ++inspections < 3,
    routeVerified: true,
  });

  adapter.finalizeAuthors = (rows) => {
    finalizations++;
    return rows;
  };

  const executor = createDomCaptureExecutor({
    adapter,
  });

  const result = await executor.run({
    budget: { maxPosts: 1 },
  });

  assert.equal(result.eligible, false);
  assert.equal(result.reason, 'ACCOUNT_UNCONFIRMED');
  assert.deepEqual(result.matched, []);
  assert.equal(finalizations, 0);
});
