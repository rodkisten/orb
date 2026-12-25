import { bookmarkTimeline } from './session-mosaico-capture-test-fixtures.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAuthorObserver } from './session-mosaico-capture-author-observer.mjs';

function fixture({ data = bookmarkTimeline(), failure } = {}) {
  const calls = [];

  const payload = { data };

  const observer = createAuthorObserver({
    sourceId: 'bookmarks',
    accountId: '999',
    isActive: () => true,
    cdp: {
      async send(method, params) {
        calls.push({ method, params });

        if (failure) throw failure;

        return {
          body: JSON.stringify(payload),
          base64Encoded: false,
        };
      },
    },
  });

  return { observer, calls };
}

const response = {
  requestId: 'request-1',
  response: { status: 200 },
};

test('reads an observed response only after loading finishes', async () => {
  const { observer, calls } = fixture();

  observer.observe(response, new URL('https://x.com/i/api/graphql/query/Bookmarks'));

  assert.equal(calls.length, 0);

  observer.finish(response);

  await new Promise(setImmediate);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'Network.getResponseBody');

  assert.deepEqual(observer.enrich({ id: '123' }), { id: '123', authorId: '456' });
});

test('ignores unrelated operations and origins', async () => {
  const { observer, calls } = fixture();

  for (const url of [
    'https://example.com/i/api/graphql/query/Bookmarks',
    'https://x.com/i/api/graphql/query/Likes',
    'http://x.com/i/api/graphql/query/Bookmarks',
  ]) {
    observer.observe(response, new URL(url));
    observer.finish(response);
  }

  await new Promise(setImmediate);

  assert.equal(calls.length, 0);
});

test('discarded responses are never read', () => {
  const { observer, calls } = fixture();

  observer.observe(response, new URL('https://x.com/i/api/graphql/query/Bookmarks'));

  observer.discard(response);
  observer.finish(response);

  assert.equal(calls.length, 0);
});

test('closing prevents late responses from enriching snapshots', async () => {
  const { observer } = fixture();

  observer.observe(response, new URL('https://x.com/i/api/graphql/query/Bookmarks'));

  observer.finish(response);
  observer.close();

  await new Promise(setImmediate);

  assert.deepEqual(observer.enrich({ id: '123' }), { id: '123' });
});

const bookmarkUrl = new URL('https://x.com/i/api/graphql/query/Bookmarks');

const capturedRows = [{ id: '123', authorId: '456' }, { id: '789' }];

function assertAuthorsOmitted(observer) {
  assert.deepEqual(observer.finalize(capturedRows), [{ id: '123' }, { id: '789' }]);
}

async function readObservedResponse(observer) {
  observer.observe(response, bookmarkUrl);
  observer.finish(response);
  await new Promise(setImmediate);
}

test('pending author evidence is omitted', () => {
  const { observer } = fixture();

  observer.observe(response, bookmarkUrl);

  assertAuthorsOmitted(observer);
});

test('in-flight author evidence is omitted', async () => {
  const { observer } = fixture();

  observer.observe(response, bookmarkUrl);
  observer.finish(response);

  assertAuthorsOmitted(observer);

  await new Promise(setImmediate);

  assert.deepEqual(observer.enrich({ id: '123' }), { id: '123' });
});

test('complete author evidence is preserved', async () => {
  const { observer } = fixture();

  observer.observe(response, bookmarkUrl);
  observer.finish(response);

  await new Promise(setImmediate);

  assert.deepEqual(observer.finalize([{ id: '123' }]), [{ id: '123', authorId: '456' }]);
});

test('discarded author evidence invalidates enrichment', () => {
  const { observer } = fixture();

  observer.observe(response, bookmarkUrl);
  observer.discard(response);

  assertAuthorsOmitted(observer);
});

test('failed response body preserves captured identities', async () => {
  const { observer } = fixture({
    failure: new Error('Response unavailable'),
  });

  await readObservedResponse(observer);

  assertAuthorsOmitted(observer);
});

test('response capacity preserves IDs without authors', () => {
  const { observer } = fixture();

  for (let index = 0; index < 33; index++) {
    observer.observe(
      {
        ...response,
        requestId: String(index),
      },
      bookmarkUrl,
    );
  }

  assertAuthorsOmitted(observer);
});

test('truncated response cannot certify authors', async () => {
  const data = bookmarkTimeline();

  const instruction = data.bookmark_timeline_v2.timeline.instructions[0];

  const entry = instruction.entries[0];

  instruction.entries = Array.from({ length: 501 }, () => entry);

  const { observer } = fixture({ data });

  await readObservedResponse(observer);

  assertAuthorsOmitted(observer);
});
