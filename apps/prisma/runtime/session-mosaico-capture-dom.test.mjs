import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  canonicalPostIdentity,
  classifyCaptureRoute,
  collectDomSnapshot,
  createDomAccumulator,
  matchDomFilters,
  normalizeDomPost,
} from './session-mosaico-capture-dom.mjs';

test('recognizes personal history likes', () => {
  assert.deepEqual(classifyCaptureRoute('/i/history/likes'), { kind: 'likes', confirmed: true });
});

test('does not assume history is bookmarks', () => {
  assert.equal(classifyCaptureRoute('/i/history').confirmed, false);
});

test('recognizes explicitly selected bookmarks', () => {
  assert.deepEqual(classifyCaptureRoute('/i/history', 'Salvos'), {
    kind: 'bookmarks',
    confirmed: true,
  });
});

test('profile likes require identity confirmation', () => {
  assert.equal(classifyCaptureRoute('/example/likes').confirmed, false);
});

test('recognizes list timeline identity', () => {
  assert.deepEqual(classifyCaptureRoute('/i/lists/123'), {
    kind: 'list',
    listId: '123',
    confirmed: true,
  });
});

test('recognizes profile lists', () => {
  assert.equal(classifyCaptureRoute('/example/lists').kind, 'profile-lists');
});

test('canonicalizes status links', () => {
  assert.deepEqual(canonicalPostIdentity('/example/status/123?s=20'), {
    id: '123',
    url: 'https://x.com/i/web/status/123',
  });
});

test('canonicalizes web status links', () => {
  assert.equal(canonicalPostIdentity('/i/web/status/123').id, '123');
});

test('rejects foreign and invalid URLs', () => {
  for (const url of [
    'https://example.org/user/status/123',
    'https://x.com.evil.org/user/status/123',
    'https://user@x.com/user/status/123',
    'http://x.com/user/status/123',
    '/user/status/abc',
    '/user/status/123/photo/1',
  ]) {
    assert.equal(canonicalPostIdentity(url), null);
  }
});

test('preserves unknown metadata', () => {
  const post = normalizeDomPost({ id: '123' });

  assert.equal(post.video, null);
  assert.equal(post.likes, null);
  assert.equal(post.retweet, null);
});

test('rejects numeric and malformed identities', () => {
  assert.equal(normalizeDomPost({ id: 123 }), null);
  assert.equal(normalizeDomPost({ id: 'abc' }), null);
});

test('unknown video is not a positive match', () => {
  const post = normalizeDomPost({ id: '123' });

  assert.equal(matchDomFilters(post, { media: 'video' }).status, 'unknown');
});

test('positive video evidence matches', () => {
  const post = normalizeDomPost({
    id: '123',
    video: true,
  });

  assert.equal(matchDomFilters(post, { media: 'video' }).status, 'matched');
});

test('unknown repost metadata is not false', () => {
  const post = normalizeDomPost({ id: '123' });

  assert.equal(matchDomFilters(post, { retweets: false }).status, 'unknown');
});

test('excludes known reposts', () => {
  const post = normalizeDomPost({
    id: '123',
    retweet: true,
  });

  assert.equal(matchDomFilters(post, { retweets: false }).status, 'excluded');
});

test('minimum counts require known metrics', () => {
  const post = normalizeDomPost({ id: '123' });

  assert.equal(matchDomFilters(post, { minLikes: 10 }).status, 'unknown');
});

test('minimum counts exclude insufficient metrics', () => {
  const post = normalizeDomPost({
    id: '123',
    likes: 5,
  });

  assert.equal(matchDomFilters(post, { minLikes: 10 }).status, 'excluded');
});

test('deduplicates across scroll snapshots', () => {
  const capture = createDomAccumulator();

  capture.ingest([{ id: '1' }, { id: '2' }]);
  capture.ingest([{ id: '2' }, { id: '3' }]);

  const result = capture.result();

  assert.equal(result.scanned, 4);
  assert.equal(result.unique, 3);
  assert.equal(result.duplicates, 1);
  assert.equal(result.matched.length, 3);
});

test('enriches unknown metadata on later snapshots', () => {
  const capture = createDomAccumulator();

  capture.ingest([{ id: '1' }]);

  capture.ingest([{ id: '1', video: true }]);

  assert.equal(capture.result({ media: 'video' }).matched.length, 1);
});

test('bounds retained posts', () => {
  const capture = createDomAccumulator({
    maxPosts: 2,
  });

  const state = capture.ingest([{ id: '1' }, { id: '2' }, { id: '3' }]);

  assert.equal(state.full, true);
  assert.equal(capture.result().unique, 2);
  assert.equal(capture.result().dropped, 1);
});

test('rejects invalid capture limits', () => {
  assert.throws(() => createDomAccumulator({ maxPosts: 0 }), /INVALID_CAPTURE_LIMIT/);
});

test('collects article identity without tweet test id', () => {
  const previousLocation = globalThis.location;

  globalThis.location = {
    origin: 'https://x.com',
  };

  try {
    const anchor = {
      href: 'https://x.com/example/status/123',
      closest: (selector) => (selector.includes('article') ? article : null),
    };

    const article = {
      closest: () => null,
      parentElement: { closest: () => null },
      querySelector: () => null,
      querySelectorAll(selector) {
        if (selector === 'time') {
          return [
            {
              closest: (selector) =>
                selector === 'a[href]' ? anchor : selector.includes('article') ? article : null,
            },
          ];
        }

        return [];
      },
    };

    const root = {
      querySelector: () => null,
      querySelectorAll: () => [article],
    };

    const snapshot = collectDomSnapshot(canonicalPostIdentity, root);

    assert.equal(snapshot.rows.length, 1);
    assert.equal(snapshot.rows[0].id, '123');
    assert.equal(snapshot.rows[0].video, null);
  } finally {
    if (previousLocation === undefined) {
      delete globalThis.location;
    } else {
      globalThis.location = previousLocation;
    }
  }
});
