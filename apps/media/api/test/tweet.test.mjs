import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './load-worker.mjs';
const { tweetId, normalizeFx, resolveTweet } = await loadModule(
  new URL('../src/tweet.ts', import.meta.url),
);

const post = {
  id: '123',
  text: 'Hello',
  created_at: '2026-01-01T00:00:00Z',
  author: {
    name: 'Example',
    screen_name: 'example',
    avatar_url: 'https://pbs.twimg.com/profile_images/a.jpg',
  },
  media: {
    photos: [
      { url: 'https://pbs.twimg.com/media/a.jpg' },
      { url: 'https://example.org/image.jpg' },
    ],
  },
};

test('accepts canonical status links, rejects spoofed URLs', () => {
  assert.equal(tweetId('https://twitter.com/example/status/123?s=20'), '123');
  assert.equal(tweetId('https://x.com/i/web/status/123'), '123');
  for (const url of [
    'https://x.com.evil.com/example/status/123',
    'https://user@x.com/example/status/123',
    'https://x.com/example',
  ]) {
    assert.equal(tweetId(url), null);
  }
});

test('normalizes public posts and bounds nested quotes and media hosts', () => {
  const result = normalizeFx({ ...post, quote: { ...post, id: '456', quote: post } });
  assert.equal(result.text, 'Hello');
  assert.equal(result.media.length, 1);
  assert.equal(result.quote.id, '456');
  assert.equal(result.quote.quote, undefined);
  assert.equal(normalizeFx({ ...post, author: { ...post.author, protected: true } }), undefined);
});

test('requires explicit provider configuration and caches successful responses per tenant', async () => {
  const url = 'https://x.com/example/status/123';
  assert.equal((await resolveTweet({}, url, 'test')).status, 503);
  let calls = 0;
  const fetcher = async () => {
    calls++;
    return Response.json({ tweet: post });
  };
  const env = { MEDIA_FXTWITTER_ENABLED: 'true' };
  assert.equal((await resolveTweet(env, url, 'a', fetcher)).status, 200);
  assert.equal((await resolveTweet(env, url, 'a', fetcher)).status, 200);
  assert.equal((await resolveTweet(env, url, 'b', fetcher)).status, 200);
  assert.equal(calls, 2);
});
