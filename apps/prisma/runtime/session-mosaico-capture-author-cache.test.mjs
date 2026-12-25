import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthorIdentityCache } from './session-mosaico-capture-author-cache.mjs';

test('enriches only the matching tweet', () => {
  const cache = createAuthorIdentityCache();

  cache.observe('123', '456');

  assert.deepEqual(cache.enrich({ id: '123' }), { id: '123', authorId: '456' });

  assert.deepEqual(cache.enrich({ id: '999' }), { id: '999' });
});

test('conflicting author identities are suppressed', () => {
  const cache = createAuthorIdentityCache();

  cache.observe('123', '456');
  cache.observe('123', '789');
  cache.observe('123', '456');

  assert.deepEqual(cache.enrich({ id: '123', authorId: '456' }), {
    id: '123',
    authorConflict: true,
  });
});

test('rejects invalid identities and bounds capacity', () => {
  const cache = createAuthorIdentityCache({
    maxPosts: 1,
  });

  assert.equal(cache.observe('123', 'username'), false);
  assert.equal(cache.observe('123', '456'), true);
  assert.equal(cache.observe('999', '789'), false);
});

test('clears identities at session termination', () => {
  const cache = createAuthorIdentityCache();

  cache.observe('123', '456');
  cache.clear();

  assert.deepEqual(cache.enrich({ id: '123' }), { id: '123' });
});

test('saturation remains sticky until cache reset', () => {
  const cache = createAuthorIdentityCache({
    maxPosts: 1,
  });

  assert.equal(cache.hasSaturated(), false);

  assert.equal(cache.observe('123', '456'), true);
  assert.equal(cache.hasSaturated(), false);

  assert.equal(cache.invalidate('999'), false);
  assert.equal(cache.hasSaturated(), true);

  cache.observe('123', '456');

  assert.equal(cache.hasSaturated(), true);

  cache.clear();

  assert.equal(cache.hasSaturated(), false);
});
