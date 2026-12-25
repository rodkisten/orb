import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyTimelineContent,
  summarizeCaptureResult,
} from './session-mosaico-capture-content.mjs';

test('loading is not an empty timeline', () => {
  assert.equal(
    classifyTimelineContent({
      articleCount: 0,
      permalinkCount: 0,
      loading: true,
      explicitEmpty: true,
    }),
    'loading',
  );
});

test('unconfirmed empty timeline remains pending', () => {
  assert.equal(
    classifyTimelineContent({
      articleCount: 0,
      permalinkCount: 0,
      loading: false,
    }),
    'pending',
  );
});

test('explicit empty state is recognized', () => {
  assert.equal(
    classifyTimelineContent({
      articleCount: 0,
      permalinkCount: 0,
      explicitEmpty: true,
    }),
    'empty',
  );
});

test('articles without permalinks are not ready', () => {
  assert.equal(
    classifyTimelineContent({
      articleCount: 2,
      permalinkCount: 0,
    }),
    'pending',
  );
});

test('timeline with usable post links is ready', () => {
  assert.equal(
    classifyTimelineContent({
      articleCount: 3,
      permalinkCount: 2,
    }),
    'content',
  );
});

test('blocked page never reports content ready', () => {
  assert.equal(
    classifyTimelineContent({
      blocked: true,
      articleCount: 3,
      permalinkCount: 3,
    }),
    'unavailable',
  );
});

test('capture metrics contain counts rather than tweet identities', () => {
  assert.deepEqual(
    summarizeCaptureResult({
      scanned: 8,
      unique: 5,
      duplicates: 3,
      matched: [{ id: '123' }],
      excluded: [{ id: '456' }],
      unknown: [{ id: '789' }],
      snapshots: 2,
      scrolls: 1,
      eligible: true,
    }),
    {
      scanned: 8,
      unique: 5,
      duplicates: 3,
      matched: 1,
      excluded: 1,
      unknown: 1,
      snapshots: 2,
      scrolls: 1,
      eligible: true,
      unknownFields: {},
      semantic: null,
    },
  );
});

test('semantic telemetry counts unknown reasons without identities', () => {
  const metrics = summarizeCaptureResult({
    unknown: [
      {
        id: '987654321012345678',
        fields: ['retweet', 'reply', 'reply'],
      },
      {
        id: '987654321012345679',
        fields: ['reply', 'evidenceCapacity'],
      },
    ],
    evidence: {
      semantic: {
        responses: 2,
        rejected: 0,
        observations: 5,
        incomplete: false,
        applied: 3,
        ignored: 2,
      },
    },
  });

  assert.deepEqual(metrics.unknownFields, {
    retweet: 1,
    reply: 2,
    evidenceCapacity: 1,
  });

  assert.equal(metrics.semantic.responses, 2);
  assert.equal(metrics.semantic.applied, 3);
  assert.equal(metrics.unknown, 2);

  assert.equal(JSON.stringify(metrics).includes('987654321012345678'), false);

  assert.equal(JSON.stringify(metrics).includes('987654321012345679'), false);
});
