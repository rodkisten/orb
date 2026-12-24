import assert from 'node:assert/strict';
import { test } from 'node:test';

import { matchesAuthorScope } from './session-mosaico-capture-author-scope.mjs';

function check(sourceId, operation, variables, accountId = '999') {
  const url = new URL(`https://x.com/i/api/graphql/query/${operation}`);

  if (variables !== undefined) {
    url.searchParams.set('variables', JSON.stringify(variables));
  }

  return matchesAuthorScope({
    url,
    operation,
    sourceId,
    accountId,
  });
}

test('likes require the expected account', () => {
  assert.equal(check('likes', 'Likes', { userId: '999' }), true);

  assert.equal(check('likes', 'Likes', { userId: '888' }), false);

  assert.equal(check('likes', 'Likes', {}), false);
});

test('lists require the exact source identity', () => {
  assert.equal(check('list:123', 'ListLatestTweetsTimeline', { listId: '123' }), true);

  assert.equal(check('list:123', 'ListLatestTweetsTimeline', { listId: '456' }), false);
});

test('list identity is never inferred from numeric values', () => {
  assert.equal(check('list:123', 'ListLatestTweetsTimeline', { listId: 123 }), false);
});

test('bookmarks support implicit authenticated identity', () => {
  assert.equal(check('bookmarks', 'Bookmarks', {}), true);

  assert.equal(check('bookmarks', 'Bookmarks', undefined), true);

  assert.equal(
    check('bookmarks', 'Bookmarks', {
      userId: '888',
    }),
    false,
  );
});

test('unexpected operations cannot enrich a source', () => {
  assert.equal(
    check('bookmarks', 'Likes', {
      userId: '999',
    }),
    false,
  );
});

test('missing account prevents enrichment', () => {
  assert.equal(check('bookmarks', 'Bookmarks', {}, null), false);
});

test('invalid variables fail closed', () => {
  const url = new URL('https://x.com/i/api/graphql/query/Bookmarks');

  url.searchParams.set('variables', '{invalid');

  assert.equal(
    matchesAuthorScope({
      url,
      operation: 'Bookmarks',
      sourceId: 'bookmarks',
      accountId: '999',
    }),
    false,
  );
});

test('duplicate variables fail closed', () => {
  const url = new URL('https://x.com/i/api/graphql/query/Bookmarks');

  url.searchParams.append('variables', '{}');
  url.searchParams.append('variables', '{}');

  assert.equal(
    matchesAuthorScope({
      url,
      operation: 'Bookmarks',
      sourceId: 'bookmarks',
      accountId: '999',
    }),
    false,
  );
});
