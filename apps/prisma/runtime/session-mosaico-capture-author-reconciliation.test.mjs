import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createAuthorIdentityCache } from './session-mosaico-capture-author-cache.mjs';

import { createDomAccumulator } from './session-mosaico-capture-dom.mjs';

import { parseCaptureTimeline } from './session-mosaico-capture-parser.mjs';

test('late author evidence enriches captured posts', () => {
  const cache = createAuthorIdentityCache();

  cache.observe('123', '456');

  assert.deepEqual(cache.reconcile([{ id: '123' }]), [{ id: '123', authorId: '456' }]);
});

test('conflicting late author evidence is omitted', () => {
  const cache = createAuthorIdentityCache();

  cache.observe('123', '789');

  assert.deepEqual(cache.reconcile([{ id: '123', authorId: '456' }]), [{ id: '123' }]);
});

test('explicit invalidation cannot be reversed', () => {
  const cache = createAuthorIdentityCache();

  cache.invalidate('123');
  cache.observe('123', '456');

  assert.deepEqual(cache.reconcile([{ id: '123' }]), [{ id: '123' }]);
});

test('accumulator conflict cannot restore author identity', () => {
  const accumulator = createDomAccumulator();
  const cache = createAuthorIdentityCache();

  accumulator.ingest([
    { id: '123', authorId: '456' },
    { id: '123', authorConflict: true },
  ]);

  cache.observe('123', '456');

  const result = accumulator.result();

  assert.equal(result.matched.length, 1);

  const [post] = cache.reconcile(result.matched);

  assert.equal(post.id, '123');
  assert.equal(post.authorId, undefined);
  assert.equal(post.authorConflict, undefined);
});

test('parser distinguishes conflicting and missing authors', () => {
  const tweet = {
    rest_id: '123',
    legacy: {
      user_id_str: '456',
    },
    core: {
      user_results: {
        result: {
          rest_id: '789',
        },
      },
    },
  };

  const result = parseCaptureTimeline(
    {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [
            {
              entries: [
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: tweet,
                      },
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    },
    'bookmarks',
  );

  assert.deepEqual(result.tweetIds, ['123']);
  assert.deepEqual(result.authorConflicts, ['123']);
});
