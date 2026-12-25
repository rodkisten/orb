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
    },
  );
});
