import { bookmarkTimeline } from './session-mosaico-capture-test-fixtures.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

import { parseCaptureTimeline, serializeCaptureParser } from './session-mosaico-capture-parser.mjs';

test('serialized parser is independent of module scope', () => {
  const parser = runInNewContext(serializeCaptureParser());

  const data = bookmarkTimeline();

  const actual = parser(data, 'bookmarks');
  const expected = parseCaptureTimeline(data, 'bookmarks');

  assert.equal(JSON.stringify(actual), JSON.stringify(expected));

  assert.equal(actual.tweets[0].authorId, '456');
});

test('truncated timeline preserves IDs without author evidence', () => {
  const data = bookmarkTimeline();

  const timeline = data.bookmark_timeline_v2.timeline;

  const entry = timeline.instructions[0].entries[0];

  timeline.instructions[0].entries = Array.from({ length: 501 }, () => entry);

  const parser = runInNewContext(serializeCaptureParser());

  const result = parseCaptureTimeline(data, 'bookmarks');

  assert.equal(result.authorEvidenceIncomplete, true);
  assert.deepEqual(result.tweetIds, ['123']);
  assert.equal(result.tweets, undefined);

  assert.equal(JSON.stringify(parser(data, 'bookmarks')), JSON.stringify(result));
});

test('tweet capacity cannot certify complete author evidence', () => {
  const data = bookmarkTimeline();

  data.bookmark_timeline_v2.timeline.instructions = Array.from(
    { length: 201 },
    (_, index) =>
      bookmarkTimeline(String(index + 1), '456').bookmark_timeline_v2.timeline.instructions[0],
  );

  const result = parseCaptureTimeline(data, 'bookmarks');

  assert.equal(result.tweetIds.length, 200);
  assert.equal(result.authorEvidenceIncomplete, true);
  assert.equal(result.tweets, undefined);
});
