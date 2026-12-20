import { test } from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "./load-worker.mjs";
const { tweetId, normalizeFx, resolveTweet } = await loadModule(
  new URL("../src/tweet.ts", import.meta.url),
);

const post = {
  id: "123",
  text: "Hello",
  created_at: "2026-01-01T00:00:00Z",
  author: {
    name: "Example",
    screen_name: "example",
    avatar_url: "https://pbs.twimg.com/profile_images/a.jpg",
  },
  media: {
    photos: [
      { url: "https://pbs.twimg.com/media/a.jpg" },
      { url: "https://example.org/image.jpg" },
    ],
  },
};

test("accepts canonical status links, rejects spoofed URLs", () => {
  assert.equal(tweetId("https://twitter.com/example/status/123?s=20"), "123");
  assert.equal(tweetId("https://x.com/i/web/status/123"), "123");
  for (const url of [
    "https://x.com.evil.com/example/status/123",
    "https://user@x.com/example/status/123",
    "https://x.com/example",
  ]) {
    assert.equal(tweetId(url), null);
  }
});

test("normalizes public posts and bounds nested quotes and media hosts", () => {
  const result = normalizeFx({
    ...post,
    quote: { ...post, id: "456", quote: post },
  });
  assert.equal(result.text, "Hello");
  assert.equal(result.media.length, 1);
  assert.equal(result.quote.id, "456");
  assert.equal(result.quote.quote, undefined);
  assert.equal(
    normalizeFx({ ...post, author: { ...post.author, protected: true } }),
    undefined,
  );
});

test("uses FxTwitter v2 by default and caches successful responses per tenant", async () => {
  const url = "https://x.com/example/status/123";
  assert.equal(
    (await resolveTweet({ MEDIA_FXTWITTER_ENABLED: "false" }, url, "test"))
      .status,
    503,
  );
  let calls = 0;
  const fetcher = async (target) => {
    calls++;
    assert.equal(target, "https://api.fxtwitter.com/2/status/123");
    return Response.json({ code: 200, status: post });
  };
  const env = {};
  assert.equal((await resolveTweet(env, url, "a", fetcher)).status, 200);
  assert.equal((await resolveTweet(env, url, "a", fetcher)).status, 200);
  assert.equal((await resolveTweet(env, url, "b", fetcher)).status, 200);
  assert.equal(calls, 2);
});

test("preserves GIFs and picks compatible MP4 formats", () => {
  const result = normalizeFx({
    ...post,
    media: {
      videos: [
        {
          type: "gif",
          url: "https://video.twimg.com/gif/a.mp4",
          width: 640,
          height: 320,
        },
        {
          type: "video",
          url: "https://video.twimg.com/video/a.m3u8",
          formats: [
            {
              container: "mp4",
              codec: "h264",
              bitrate: 100,
              url: "https://video.twimg.com/video/a.mp4",
            },
            {
              container: "mp4",
              codec: "hevc",
              bitrate: 200,
              url: "https://video.twimg.com/video/b.mp4",
            },
          ],
        },
      ],
    },
  });
  assert.equal(result.media[0].type, "gif");
  assert.equal(result.media[0].width, 640);
  assert.equal(result.media[1].url, "https://video.twimg.com/video/a.mp4");
});

test("never retries an upstream denied or rate-limited post with another provider", async () => {
  for (const status of [403, 404, 429]) {
    let calls = 0;
    const response = await resolveTweet(
      { MEDIA_X_BEARER_TOKEN: "configured" },
      "https://x.com/example/status/987",
      "denied",
      async () => {
        calls++;
        return new Response(null, { status });
      },
    );
    assert.equal(response.status, status);
    assert.equal(calls, 1);
  }
});

test("falls back from FxTwitter to VxTwitter on upstream failure", async () => {
  const calls = [];
  const response = await resolveTweet(
    { MEDIA_X_BEARER_TOKEN: "configured" },
    "https://x.com/example/status/123",
    "fallback-test",
    async (target) => {
      calls.push(target);
      if (calls.length === 1) return new Response(null, { status: 502 });
      return Response.json({
        tweetID: "123",
        text: "Hello",
        user_name: "Example",
        user_screen_name: "example",
        user_profile_image_url: "https://pbs.twimg.com/profile_images/a.jpg",
        date: "2026-01-01T00:00:00Z",
        media_extended: [
          {
            type: "gif",
            url: "https://video.twimg.com/gif/a.mp4",
            size: { width: 640, height: 320 },
          },
        ],
      });
    },
  );
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.provider, "vx");
  assert.equal(body.tweet.media[0].type, "gif");
  assert.deepEqual(calls, [
    "https://api.fxtwitter.com/2/status/123",
    "https://api.vxtwitter.com/i/status/123",
  ]);
});
