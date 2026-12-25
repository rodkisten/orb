import assert from "node:assert/strict";
import { test } from "node:test";

import { semanticObservation } from "./session-mosaico-capture-semantic.mjs";

import { createDomAccumulator } from "./session-mosaico-capture-dom.mjs";

import { parseCaptureSemanticEvidence } from "./session-mosaico-capture-parser.mjs";

import { createDomCaptureExecutor } from "./session-mosaico-capture-executor.mjs";

function tweet(overrides = {}) {
  return {
    __typename: "Tweet",
    rest_id: "101",
    legacy: {
      id_str: "101",
      user_id_str: "201",
      full_text: "fixture",
      created_at: "fixture",
      is_quote_status: false,
      favorite_count: 12,
      retweet_count: 3,
      entities: {
        hashtags: [],
        user_mentions: [],
      },
      ...overrides,
    },
  };
}

function observation(overrides = {}) {
  return {
    ...semanticObservation(tweet(overrides)),
    observedAt: 100,
  };
}

const filters = {
  retweets: false,
  replies: false,
};

test("complete structured original resolves social fields", () => {
  const { metadata } = observation();

  assert.equal(metadata.retweet, false);
  assert.equal(metadata.reply, false);
  assert.equal(metadata.quote, false);
});

test("partial structured tweet remains unknown", () => {
  const row = semanticObservation({
    rest_id: "101",
    legacy: {},
  });

  assert.equal(row.metadata.retweet, null);
  assert.equal(row.metadata.reply, null);
});

test("explicit retweet and reply remain positive", () => {
  const { metadata } = observation({
    retweeted_status_id_str: "301",
    in_reply_to_status_id_str: "401",
  });

  assert.equal(metadata.retweet, true);
  assert.equal(metadata.reply, true);
});

test("native video and animated gif remain distinct", () => {
  const video = observation({
    extended_entities: {
      media: [{ type: "video" }],
    },
  });

  const gif = observation({
    extended_entities: {
      media: [{ type: "animated_gif" }],
    },
  });

  assert.equal(video.metadata.video, true);
  assert.equal(gif.metadata.video, false);
});

test("late evidence resolves previously unknown tweet", () => {
  const accumulator = createDomAccumulator();

  accumulator.ingest([{ id: "101" }]);

  assert.equal(accumulator.result(filters).unknown.length, 1);

  accumulator.enrich([observation()]);

  const result = accumulator.result(filters);

  assert.equal(result.matched.length, 1);
  assert.equal(result.scanned, 1);
  assert.equal(result.unique, 1);
});

test("semantic evidence cannot introduce unseen identities", () => {
  const accumulator = createDomAccumulator();

  accumulator.ingest([{ id: "999" }]);

  const counts = accumulator.enrich([observation()]);

  assert.equal(counts.applied, 0);
  assert.equal(counts.ignored, 1);
  assert.equal(accumulator.result(filters).matched.length, 0);
});

test("conflicting social evidence remains unknown", () => {
  const accumulator = createDomAccumulator();

  accumulator.ingest([{ id: "101", retweet: true }]);

  accumulator.enrich([observation()]);

  const result = accumulator.result(filters);

  assert.equal(result.matched.length, 0);
  assert.equal(result.unknown.length, 1);
});

test("structured retweet is excluded by existing filters", () => {
  const accumulator = createDomAccumulator();

  accumulator.ingest([{ id: "101" }]);

  accumulator.enrich([observation({ retweeted_status_id_str: "301" })]);

  assert.equal(accumulator.result(filters).excluded.length, 1);
});

test("semantic parser returns only bounded metadata", () => {
  const data = {
    bookmark_timeline_v2: {
      timeline: {
        instructions: [
          {
            entries: [
              {
                content: {
                  itemContent: {
                    tweet_results: {
                      result: tweet(),
                    },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  };

  const rows = parseCaptureSemanticEvidence(data, "bookmarks");

  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, "101");
  assert.equal(rows[0].metadata.reply, false);
  assert.equal(JSON.stringify(rows).includes("full_text"), false);
});

test("executor reconciles semantics before final filters", async () => {
  const executor = createDomCaptureExecutor({
    adapter: {
      async inspect() {
        return {
          identityVerified: true,
          routeVerified: true,
          contentState: "content",
        };
      },
      async snapshot() {
        return { rows: [{ id: "101" }] };
      },
      async scroll() {
        return { moved: true };
      },
      semanticEvidence() {
        return {
          rows: [observation()],
          metrics: { incomplete: false },
        };
      },
    },
  });

  const result = await executor.run({
    filters,
    budget: {
      maxPosts: 1,
      maxScrolls: 0,
    },
  });

  assert.equal(result.eligible, true);
  assert.equal(result.matched.length, 1);
  assert.equal(result.unknown.length, 0);
});
