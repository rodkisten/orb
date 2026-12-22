import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createDomAccumulator } from './session-mosaico-capture-dom.mjs';

import { createEvidenceMerger } from './session-mosaico-capture-evidence.mjs';

test('latest metric replaces stale metric', () => {
  const capture = createDomAccumulator();

  capture.ingest([{ id: '1', likes: 10 }]);
  capture.ingest([{ id: '1', likes: 100 }]);

  const result = capture.result({
    minLikes: 50,
  });

  assert.equal(result.matched.length, 1);
  assert.equal(result.matched[0].likes, 100);
});

test('metrics may decrease', () => {
  const capture = createDomAccumulator();

  capture.ingest([{ id: '1', likes: 100 }]);
  capture.ingest([{ id: '1', likes: 10 }]);

  const result = capture.result({
    minLikes: 50,
  });

  assert.equal(result.matched.length, 0);
  assert.equal(result.excluded.length, 1);
});

test('boolean contradictions become unknown', () => {
  const capture = createDomAccumulator();

  capture.ingest([{ id: '1', video: true }]);
  capture.ingest([{ id: '1', video: false }]);

  const result = capture.result({
    media: 'video',
  });

  assert.equal(result.matched.length, 0);
  assert.equal(result.unknown.length, 1);
  assert.equal(result.evidence.conflictingPosts, 1);
});

test('unknown observations preserve evidence', () => {
  const capture = createDomAccumulator();

  capture.ingest([{ id: '1', video: true }]);
  capture.ingest([{ id: '1', video: null }]);

  assert.equal(capture.result({ media: 'video' }).matched.length, 1);
});

test('redundant booleans do not exhaust capacity', () => {
  const merger = createEvidenceMerger({
    maxObservations: 2,
  });

  for (let i = 0; i < 100; i++) {
    const result = merger.ingest({
      id: '1',
      source: 'dom',
      observedAt: i,
      metadata: { video: true },
    });

    assert.equal(result.accepted, true);
  }

  const result = merger.ingest({
    id: '1',
    source: 'authorized-metadata',
    observedAt: 101,
    metadata: { reply: false },
  });

  assert.equal(result.accepted, true);
  assert.equal(merger.resolve('1').metadata.reply, false);
});

test('redundant unknowns do not exhaust capacity', () => {
  const merger = createEvidenceMerger({
    maxObservations: 1,
  });

  for (let i = 0; i < 100; i++) {
    assert.equal(
      merger.ingest({
        id: '1',
        source: 'dom',
        observedAt: i,
        metadata: { video: null },
      }).accepted,
      true,
    );
  }

  assert.equal(
    merger.ingest({
      id: '1',
      source: 'dom',
      observedAt: 101,
      metadata: { video: true },
    }).accepted,
    true,
  );
});

test('saturated evidence cannot produce matches', () => {
  const capture = createDomAccumulator({
    maxObservations: 1,
  });

  capture.ingest([{ id: '1', video: true }]);
  capture.ingest([{ id: '1', video: false }]);

  const result = capture.result({
    media: 'video',
  });

  assert.equal(result.matched.length, 0);
  assert.equal(result.unknown.length, 1);
  assert.equal(result.evidence.saturatedPosts, 1);
  assert.equal(result.evidence.observationDrops, 1);
});

test('same timestamp snapshots preserve order', () => {
  const capture = createDomAccumulator({
    now: () => 1000,
  });

  capture.ingest([{ id: '1', likes: 10 }]);
  capture.ingest([{ id: '1', likes: 20 }]);

  assert.equal(capture.result().matched[0].likes, 20);
});

test('same snapshot contradictory metrics stay unknown', () => {
  const capture = createDomAccumulator();

  capture.ingest([
    { id: '1', likes: 10 },
    { id: '1', likes: 20 },
  ]);

  const result = capture.result({
    minLikes: 1,
  });

  assert.equal(result.unknown.length, 1);
  assert.equal(result.evidence.conflictingPosts, 1);
});

test('backwards clock preserves snapshot ordering', () => {
  let timestamp = 1000;

  const capture = createDomAccumulator({
    now: () => timestamp,
  });

  capture.ingest([{ id: '1', likes: 10 }]);

  timestamp = 500;

  capture.ingest([{ id: '1', likes: 20 }]);

  assert.equal(capture.result().matched[0].likes, 20);
});

test('identity isolation survives integration', () => {
  const capture = createDomAccumulator();

  capture.ingest([
    { id: '1', video: true },
    { id: '2', photo: true },
  ]);

  const result = capture.result({
    media: 'video',
  });

  assert.equal(result.matched.length, 1);
  assert.equal(result.matched[0].id, '1');
  assert.equal(result.unknown.length, 1);
});

test('capacity preserves deduplication statistics', () => {
  const capture = createDomAccumulator({
    maxPosts: 2,
  });

  capture.ingest([
    { id: '1' },
    { id: '2' },
    { id: '3' },
    { id: '1', video: true },
    { id: 'invalid' },
  ]);

  const result = capture.result();

  assert.equal(result.scanned, 5);
  assert.equal(result.unique, 2);
  assert.equal(result.duplicates, 1);
  assert.equal(result.dropped, 1);
  assert.equal(result.invalid, 1);
});

test('known negative classification remains usable', () => {
  const capture = createDomAccumulator();

  capture.ingest([
    {
      id: '1',
      video: true,
      retweet: false,
      reply: false,
    },
  ]);

  const result = capture.result({
    media: 'video',
    retweets: false,
    replies: false,
  });

  assert.equal(result.matched.length, 1);
});
