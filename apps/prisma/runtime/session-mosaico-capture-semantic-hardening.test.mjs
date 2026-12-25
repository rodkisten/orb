import assert from 'node:assert/strict';
import test from 'node:test';
import { semanticObservation } from './session-mosaico-capture-semantic.mjs';

function tweet(overrides = {}, top = {}) {
  return {
    __typename: 'Tweet',
    rest_id: '123',
    legacy: {
      id_str: '123',
      user_id_str: '456',
      full_text: 'Example',
      created_at: '2026-12-25',
      is_quote_status: false,
      favorite_count: 0,
      retweet_count: 0,
      entities: {
        hashtags: [],
        user_mentions: [],
      },
      ...overrides,
    },
    ...top,
  };
}

function metadata(legacy = {}, top = {}) {
  return semanticObservation(tweet(legacy, top)).metadata;
}

test('malformed reply reference cannot become negative evidence', () => {
  for (const value of ['', false, {}, [], 123, 'invalid']) {
    assert.equal(metadata({ in_reply_to_status_id_str: value }).reply, null);
  }
});

test('malformed reply user reference remains unknown', () => {
  assert.equal(metadata({ in_reply_to_user_id_str: false }).reply, null);
});

test('valid reply evidence remains positive', () => {
  assert.equal(metadata({ in_reply_to_status_id_str: '789' }).reply, true);
});

test('malformed repost reference remains unknown', () => {
  for (const value of ['', false, {}, [], 123, 'invalid']) {
    assert.equal(metadata({ retweeted_status_id_str: value }).retweet, null);
  }
});

test('malformed repost result remains unknown', () => {
  for (const value of [false, true, 123, 'invalid', []]) {
    assert.equal(metadata({ retweeted_status_result: value }).retweet, null);
  }
});

test('malformed top-level repost result remains unknown', () => {
  assert.equal(metadata({}, { retweeted_status_result: false }).retweet, null);
});

test('positive reference takes precedence over malformed sibling', () => {
  assert.equal(
    metadata({
      in_reply_to_status_id_str: '789',
      in_reply_to_user_id_str: false,
    }).reply,
    true,
  );
});

test('malformed media container cannot imply no media', () => {
  const result = metadata({
    extended_entities: {
      media: {},
    },
  });

  assert.equal(result.video, null);
  assert.equal(result.photo, null);
});

test('complete legacy absence retains existing contract', () => {
  const result = metadata();

  assert.equal(result.retweet, false);
  assert.equal(result.reply, false);
});

test('partial legacy absence remains unknown', () => {
  const result = metadata({ created_at: undefined });

  assert.equal(result.retweet, null);
  assert.equal(result.reply, null);
});
