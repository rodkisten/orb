import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createDiscoveryReporter,
  describeCapturePath,
  describeNetworkResponse,
} from "./session-mosaico-capture-discovery.mjs";

test("network discovery never returns variable values or query identifiers", () => {
  const url = new URL(
    "https://x.com/i/api/graphql/privateQueryIdentifier/Likes",
  );

  url.searchParams.set(
    "variables",
    JSON.stringify({
      userId: "123456789",
      cursor: "private-cursor",
      count: 20,
      unexpected: "private-value",
    }),
  );

  const result = describeNetworkResponse(url, 200);

  assert.deepEqual(result, {
    transport: "graphql",
    operation: "Likes",
    status: 200,
    variables: {
      state: "valid",
      keys: ["userId", "cursor", "count"],
    },
  });

  const serialized = JSON.stringify(result);

  for (const secret of [
    "123456789",
    "private-cursor",
    "private-value",
    "privateQueryIdentifier",
  ]) {
    assert.equal(serialized.includes(secret), false);
  }
});

test("unknown operations are observable without accepting them", () => {
  const url = new URL("https://x.com/i/api/graphql/query/ExampleTimeline");

  assert.equal(describeNetworkResponse(url, 200).operation, "ExampleTimeline");
});

test("foreign origins are ignored", () => {
  assert.equal(
    describeNetworkResponse(
      new URL("https://example.com/graphql/query/Likes"),
      200,
    ),
    null,
  );
});

test("non graphql API paths are not exposed", () => {
  assert.deepEqual(
    describeNetworkResponse(new URL("https://x.com/i/api/private/path"), 200),
    {
      transport: "other-api",
      status: 200,
    },
  );
});

test("route categories preserve privacy and distinguish bookmarks variants", () => {
  assert.equal(
    describeCapturePath("/i/history/bookmarks"),
    "history-bookmarks",
  );
  assert.equal(describeCapturePath("/i/bookmarks/all"), "bookmarks-all");
  assert.equal(describeCapturePath("/i/bookmarks/123456"), "bookmark-folder");
  assert.equal(describeCapturePath("/private_user/likes"), "profile-likes");
  assert.equal(describeCapturePath("/private/path"), "unknown");
});

test("discovery deduplicates and bounds telemetry", () => {
  const events = [];
  const report = createDiscoveryReporter("test", (line) => events.push(line));

  report({ index: 0 });
  report({ index: 0 });

  for (let index = 1; index < 100; index++) {
    report({ index });
  }

  assert.equal(events.length, 64);
});

test("telemetry sink failures do not affect capture", () => {
  const report = createDiscoveryReporter("test", () => {
    throw new Error("sink unavailable");
  });

  assert.doesNotThrow(() => report({ transport: "graphql" }));
});
