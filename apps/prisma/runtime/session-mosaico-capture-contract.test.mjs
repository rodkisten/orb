import assert from 'node:assert/strict';
import { test } from 'node:test';
import { captureKind, resolveCaptureContract } from './session-mosaico-capture-contract.mjs';

function registry({
  operation = 'Likes',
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
  assert.equal(contract.operation, 'Likes');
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
        registry({ endpoint: 'https://attacker.invalid/graphql/abc/Likes' }),
        'likes',
      ),
    /CONTRACT_DRIFT/,
  );
  await assert.rejects(
    () => resolveCaptureContract(registry(), 'bookmarks'),
    /CONTRACT_UNAVAILABLE/,
  );
});

test('canonical operations survive registry persistence', async () => {
  const { captureOperations } = await import('./session-mosaico-capture-operations.mjs');

  const { sanitizePersistentContract } = await import('./persistence-policy.mjs');

  const sources = {
    likes: 'likes',
    bookmarks: 'bookmarks',
    list: 'list:42',
  };

  for (const [kind, operation] of Object.entries(captureOperations)) {
    const variables = [
      'count',
      'cursor',
      ...(kind === 'likes' ? ['userId'] : []),
      ...(kind === 'list' ? ['listId'] : []),
    ];

    const input = registry({ operation, variables });
    const page = await input.page(0);
    const entry = page.entries[0];

    const persisted = sanitizePersistentContract(entry.contract);

    assert.ok(persisted, `Persistence rejected ${kind}`);
    assert.equal(persisted.operation, operation);

    const stored = {
      page: async () => ({
        ...page,
        entries: [
          {
            ...entry,
            contract: persisted,
          },
        ],
      }),
    };

    const resolved = await resolveCaptureContract(stored, sources[kind]);

    assert.equal(resolved.operation, operation);
    assert.equal(resolved.queryId, persisted.queryId);
    assert.equal(resolved.endpoint, persisted.endpoint);
    assert.deepEqual(resolved.variables, persisted.variables);
  }
});
