import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCaptureTimeline } from './session-mosaico-capture-parser.mjs';

function entry(id, legacy = {}) {
  return {
    content: {
      itemContent: {
        tweet_results: {
          result: {
            rest_id: id,
            legacy: {
              favorite_count: 10,
              retweet_count: 3,
              ...legacy,
            },
          },
        },
      },
    },
  };
}

const bottom = { content: { cursorType: 'Bottom', value: 'next-opaque' } };
const like = (entries) => ({
  user_result_by_rest_id: {
    result: {
      favorites_by_time_timeline_v2: {
        timeline: { instructions: [{ entries }] },
      },
    },
  },
});
const bookmark = (entries) => ({
  bookmark_timeline_v2: { timeline: { instructions: [{ entries }] } },
});
const list = (entries) => ({
  list: {
    tweets_timeline: { timeline: { instructions: [{ entries }] } },
  },
});

test('parses likes, bookmarks and list identities without forwarding bodies', () => {
  for (const [kind, data] of [
    ['likes', like([entry('101'), entry('101'), bottom])],
    ['bookmarks', bookmark([entry('101'), bottom])],
    ['list', list([entry('101'), bottom])],
  ]) {
    const parsed = parseCaptureTimeline(data, kind);
    assert.deepEqual(parsed.tweetIds, ['101']);
    assert.equal(parsed.cursor, 'next-opaque');
    assert.equal(parsed.scanned, kind === 'likes' ? 2 : 1);
    assert.equal(JSON.stringify(parsed).includes('favorite_count'), false);
  }
});

test('filters retweets, replies, quotes, counts and only native video', () => {
  const entries = [
    entry('1', { retweeted_status_result: { result: {} } }),
    entry('2', { in_reply_to_status_id_str: '42' }),
    entry('3', { is_quote_status: true }),
    entry('4', { favorite_count: 1 }),
    entry('5', { extended_entities: { media: [{ type: 'photo' }] } }),
    entry('6', { extended_entities: { media: [{ type: 'animated_gif' }] } }),
    entry('7', { extended_entities: { media: [{ type: 'video' }] } }),
  ];
  assert.deepEqual(
    parseCaptureTimeline(like(entries), 'likes', {
      retweets: false,
      replies: false,
      quotes: false,
      minLikes: 2,
      minRetweets: 3,
      media: 'video',
    }).tweetIds,
    ['7'],
  );
});

test('rejects unknown schema rather than silently advancing pagination', () => {
  for (const payload of [{}, null, { bookmark_timeline_v2: {} }]) {
    assert.throws(() => parseCaptureTimeline(payload, 'bookmarks'), /INVALID_RESPONSE/);
  }
});

test('extracts bottom cursor and nested timeline module tweets', () => {
  const nested = {
    content: {
      items: [{ item: { itemContent: entry('777').content.itemContent } }],
    },
  };
  const result = parseCaptureTimeline(
    bookmark([nested, { content: { cursor_type: 'Bottom', value: 'page-2' } }]),
    'bookmarks',
  );
  assert.deepEqual(result.tweetIds, ['777']);
  assert.equal(result.cursor, 'page-2');
});

