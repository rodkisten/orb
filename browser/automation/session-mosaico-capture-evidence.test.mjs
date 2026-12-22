import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createEvidenceMerger } from './session-mosaico-capture-evidence.mjs';

function add(merger, metadata, { id = '100', source = 'dom', observedAt = 1000 } = {}) {
  return merger.ingest({
    id,
    source,
    observedAt,
    metadata,
  });
}

test('unknown values remain unknown', () => {
  const merger = createEvidenceMerger();

  add(merger, {
    video: true,
    retweet: null,
  });

  const result = merger.resolve('100');

  assert.equal(result.metadata.video, true);
  assert.equal(result.metadata.retweet, null);
});

test('authorized metadata enriches unknown fields', () => {
  const merger = createEvidenceMerger();

  add(merger, {
    video: true,
    reply: null,
  });

  add(merger, { reply: false }, { source: 'authorized-metadata' });

  const result = merger.resolve('100');

  assert.equal(result.metadata.video, true);
  assert.equal(result.metadata.reply, false);

  assert.deepEqual(result.provenance.reply, ['authorized-metadata']);
});

test('conflicting booleans fail closed', () => {
  const merger = createEvidenceMerger();

  add(merger, { reply: true });

  add(merger, { reply: false }, { source: 'authorized-metadata' });

  const result = merger.resolve('100');

  assert.equal(result.metadata.reply, null);
  assert.deepEqual(result.conflicts, ['reply']);
});

test('null cannot erase known evidence', () => {
  const merger = createEvidenceMerger();

  add(merger, { video: true });
  add(merger, { video: null });

  assert.equal(merger.resolve('100').metadata.video, true);
});

test('latest metric observation wins', () => {
  const merger = createEvidenceMerger();

  add(merger, { likes: 100 });

  add(merger, { likes: 101 }, { observedAt: 2000 });

  assert.equal(merger.resolve('100').metadata.likes, 101);
});

test('out-of-order metrics do not overwrite latest', () => {
  const merger = createEvidenceMerger();

  add(merger, { likes: 200 }, { observedAt: 2000 });

  add(merger, { likes: 100 }, { observedAt: 1000 });

  assert.equal(merger.resolve('100').metadata.likes, 200);
});

test('simultaneous metric conflicts remain unknown', () => {
  const merger = createEvidenceMerger();

  add(merger, { likes: 100 });
  add(merger, { likes: 101 });

  assert.equal(merger.resolve('100').metadata.likes, null);
});

test('explicit zero is preserved', () => {
  const merger = createEvidenceMerger();

  add(merger, {
    likes: 0,
    retweets: 0,
  });

  assert.equal(merger.resolve('100').metadata.likes, 0);
});

test('post identities are isolated', () => {
  const merger = createEvidenceMerger();

  add(merger, { video: true });

  add(merger, { photo: true }, { id: '200' });

  assert.equal(merger.resolve('100').metadata.photo, null);

  assert.equal(merger.resolve('200').metadata.video, null);

  assert.equal(merger.list().length, 2);
});

test('unknown sources are rejected', () => {
  const merger = createEvidenceMerger();

  assert.throws(() => add(merger, { video: true }, { source: 'unknown' }), /INVALID_EVIDENCE/);
});

test('invalid values are rejected atomically', () => {
  const merger = createEvidenceMerger();

  assert.throws(
    () =>
      add(merger, {
        video: true,
        likes: -1,
      }),
    /INVALID_EVIDENCE_VALUE/,
  );

  assert.equal(merger.resolve('100'), null);
});

test('unknown metadata fields are rejected', () => {
  const merger = createEvidenceMerger();

  assert.throws(
    () =>
      add(merger, {
        unexpected: true,
      }),
    /UNKNOWN_EVIDENCE_FIELD/,
  );
});

test('post capacity is bounded', () => {
  const merger = createEvidenceMerger({
    maxPosts: 1,
  });

  add(merger, { video: true });

  assert.deepEqual(add(merger, { video: true }, { id: '200' }), {
    accepted: false,
    reason: 'POST_LIMIT',
  });
});

test('observation capacity is bounded', () => {
  const merger = createEvidenceMerger({
    maxObservations: 1,
  });

  add(merger, { video: true });

  assert.deepEqual(add(merger, { video: false }), {
    accepted: false,
    reason: 'OBSERVATION_LIMIT',
  });
});

test('provenance includes agreeing sources', () => {
  const merger = createEvidenceMerger();

  add(merger, { video: true });

  add(merger, { video: true }, { source: 'authorized-metadata' });

  assert.deepEqual(merger.resolve('100').provenance.video, ['authorized-metadata', 'dom']);
});
