import assert from "node:assert/strict";
import { test } from "node:test";

import {
  extractLists,
  mergeListPages,
  normalizeList,
} from "./session-x-lists-contract.mjs";

const fixture = {
  __typename: "List",
  id_str: "12345678901234567890",
  name: "My list",
  description: "Description",
  member_count: 120,
  subscriber_count: 15,
  private: true,
  is_owner: true,
  pinned: false,
  custom_banner_media: {
    media_info: {
      original_img_url: "https://pbs.twimg.com/list_banner/example.jpg",
    },
  },
};

test("preserves large list IDs without numeric conversion", () => {
  const result = normalizeList(fixture);

  assert.equal(result.id, fixture.id_str);
  assert.equal(result.name, "My list");
  assert.equal(result.memberCount, 120);
  assert.equal(result.private, true);
  assert.equal(result.owned, true);
  assert.equal(result.pinned, false);
});

test("normalizes list cover", () => {
  const result = normalizeList(fixture);

  assert.equal(
    result.coverUrl,
    fixture.custom_banner_media.media_info.original_img_url,
  );
});

test("rejects unsafe image origins", () => {
  const result = normalizeList({
    ...fixture,
    custom_banner_media: {
      media_info: {
        original_img_url: "https://example.com/image.jpg",
      },
    },
  });

  assert.equal(result.coverUrl, null);
});

test("rejects malformed IDs", () => {
  assert.equal(
    normalizeList({
      ...fixture,
      id_str: "../private",
    }),
    null,
  );
});

test("unknown metadata remains unknown", () => {
  const result = normalizeList({
    id_str: "123",
    name: "List",
  });

  assert.equal(result.private, null);
  assert.equal(result.memberCount, null);
  assert.equal(result.owned, null);
});

test("extracts nested list responses and bottom cursors", () => {
  const result = extractLists({
    data: {
      timeline: {
        entries: [
          { content: { result: fixture } },
          {
            content: {
              cursorType: "Bottom",
              value: "next-page",
            },
          },
        ],
      },
    },
  });

  assert.equal(result.lists.length, 1);
  assert.deepEqual(result.cursors, ["next-page"]);
});

test("ignores unrelated entities", () => {
  const result = extractLists({
    __typename: "User",
    id_str: "123",
    name: "Not a list",
  });

  assert.deepEqual(result.lists, []);
});

test("deduplicates repeated lists", () => {
  const result = extractLists({
    entries: [fixture, fixture],
  });

  assert.equal(result.lists.length, 1);
});

test("merges pages without losing known metadata", () => {
  const first = extractLists(fixture);

  const second = extractLists({
    __typename: "List",
    id_str: fixture.id_str,
    name: "Updated list",
  });

  const result = mergeListPages([first, second]);

  assert.equal(result.length, 1);
  assert.equal(result[0].name, "Updated list");
  assert.equal(result[0].memberCount, 120);
  assert.equal(result[0].private, true);
});

test("does not expose arbitrary response fields", () => {
  const result = normalizeList({
    ...fixture,
    authorization: "private",
    cookie: "private",
  });

  assert.equal("authorization" in result, false);
  assert.equal("cookie" in result, false);
});
