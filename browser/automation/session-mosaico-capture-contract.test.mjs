import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureKind, resolveCaptureContract } from './session-mosaico-capture-contract.mjs';

function registry({
  operation = 'likesQuery',
  variables = ['count', 'cursor', 'userId'],
  age = 0,
  endpoint = 'https://api.x.com/graphql/abc/' + operation,
} = {}) {
  return {
    page: async () => ({
      entries: [
        {
          key: 'GET:' + operation,
          lastSeen: Date.now() - age,
          contract: {
            method: 'GET',
            operation,
            queryId: 'abc',
            endpoint,
            variables,
            features: [],
          },
        },
      ],
      pageSize: 10,
      total: 1,
    }),
  };
}

test('source identities map to only three known timeline operations', () => {
  assert.equal(captureKind('likes'), 'likes');
  assert.equal(captureKind('bookmarks'), 'bookmarks');
  assert.equal(captureKind('list:42'), 'list');
  for (const value of ['timeline', 'list:abc', '../likes', 'list:42/hi'])
    assert.equal(captureKind(value), null);
});

test('uses current sanitized contract without hardcoded query IDs', async () => {
  const contract = await resolveCaptureContract(registry(), 'likes');
  assert.equal(contract.queryId, 'abc');
  assert.equal(contract.operation, 'likesQuery');
});

test('rejects stale, drifted and unknown operations', async () => {
  await assert.rejects(
    () => resolveCaptureContract(registry({ age: 90000000 }), 'likes'),
    /CONTRACT_UNAVAILABLE/,
  );
  await assert.rejects(
    () => resolveCaptureContract(registry({ variables: ['cursor'] }), 'likes'),
    /CONTRACT_DRIFT/,
  );
  await assert.rejects(
    () =>
      resolveCaptureContract(
        registry({ endpoint: 'https://attacker.invalid/graphql/abc/likesQuery' }),
        'likes',
      ),
    /CONTRACT_DRIFT/,
  );
  await assert.rejects(
    () => resolveCaptureContract(registry(), 'bookmarks'),
    /CONTRACT_UNAVAILABLE/,
  );
});

