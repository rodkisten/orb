import { bookmarkTimeline } from './session-mosaico-capture-test-fixtures.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createEvidenceMerger } from './session-mosaico-capture-evidence.mjs';
import { createDomAccumulator } from './session-mosaico-capture-dom.mjs';
import { createMosaicoCaptureClient } from './session-mosaico-capture-api.mjs';
import { parseCaptureTimeline } from './session-mosaico-capture-parser.mjs';

test('parser preserves explicit author identity', () => {
  const result = parseCaptureTimeline(bookmarkTimeline(), 'bookmarks');

  assert.deepEqual(result.tweets, [{ tweetId: '123', authorId: '456' }]);
});

test('conflicting authors are never resolved arbitrarily', () => {
  const evidence = createEvidenceMerger();

  for (const authorId of ['456', '789']) {
    evidence.ingest({
      id: '123',
      source: 'authorized-metadata',
      observedAt: 1,
      metadata: { authorId },
    });
  }

  const result = evidence.resolve('123');

  assert.equal(result.metadata.authorId, null);
  assert.ok(result.conflicts.includes('authorId'));
});

test('accumulator preserves identity across duplicate snapshots', () => {
  const accumulator = createDomAccumulator();

  accumulator.ingest([{ id: '123', authorId: '456' }]);
  accumulator.ingest([{ id: '123' }]);

  const result = accumulator.result();

  assert.equal(result.matched.length, 1);
  assert.equal(result.matched[0].authorId, '456');

  accumulator.ingest([{ id: '123', authorId: '789' }]);

  assert.equal(accumulator.result().matched[0].authorId, undefined);
});

test('enriched transport sends exactly one payload format', async () => {
  const client = createMosaicoCaptureClient({
    origin: 'https://dev.mosaico.migos.club',
    token: 'x'.repeat(32),
    supportsAuthorIdentity: true,
    fetchImpl: async (_, options) => {
      const body = JSON.parse(options.body);

      assert.equal(Object.hasOwn(body, 'tweetIds'), false);
      assert.deepEqual(body.tweets, [{ tweetId: '123', authorId: '456' }, { tweetId: '789' }]);

      return new Response(JSON.stringify({ recorded: 2, newDeliveries: 2 }));
    },
  });

  const result = await client.page({
    accountId: '100',
    sourceId: 'likes',
    leaseToken: '12345678-1234-4234-8234-123456789012',
    cursor: null,
    tweets: [{ tweetId: '123', authorId: '456' }, { tweetId: '789' }],
  });

  assert.equal(result.code, 'OK');
});

test('late author conflicts invalidate previous observations', () => {
  const accumulator = createDomAccumulator();

  accumulator.ingest([{ id: '123', authorId: '456' }]);

  assert.equal(accumulator.result().matched[0].authorId, '456');

  accumulator.ingest([{ id: '123', authorConflict: true }]);

  accumulator.ingest([{ id: '123', authorId: '456' }]);

  const result = accumulator.result();

  assert.equal(result.matched.length, 1);
  assert.equal(result.matched[0].authorId, undefined);
});
