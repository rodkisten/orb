import assert from "node:assert/strict";
import test from "node:test";

import {
  captureKind,
  captureOperations,
  matchesCaptureOperation,
} from "./session-mosaico-capture-operations.mjs";

import {
  captureOperations as resolverOperations,
  captureKind as resolverKind,
} from "./session-mosaico-capture-contract.mjs";

import { matchesAuthorScope } from "./session-mosaico-capture-author-scope.mjs";

const sources = [
  ["likes", "Likes", { userId: "123" }],
  ["bookmarks", "Bookmarks", {}],
  ["list:456", "ListLatestTweetsTimeline", { listId: "456" }],
];

function scope(sourceId, operation, variables) {
  const url = new URL("https://x.com/");

  url.searchParams.set("variables", JSON.stringify(variables));

  return matchesAuthorScope({
    url,
    operation,
    sourceId,
    accountId: "123",
  });
}

test("resolver reexports canonical operation definitions", () => {
  assert.equal(resolverOperations, captureOperations);
  assert.equal(resolverKind, captureKind);
  assert.equal(Object.isFrozen(captureOperations), true);
});

test("canonical operations and account scope agree", () => {
  for (const [sourceId, operation, variables] of sources) {
    assert.equal(matchesCaptureOperation(sourceId, operation), true);

    assert.equal(scope(sourceId, operation, variables), true);
  }
});

test("canonical operations cannot cross source boundaries", () => {
  for (const [sourceId, operation, variables] of sources) {
    for (const candidate of Object.values(captureOperations)) {
      if (candidate === operation) continue;

      assert.equal(scope(sourceId, candidate, variables), false);
    }
  }
});

test("unverified operation aliases remain rejected", () => {
  for (const [sourceId, , variables] of sources) {
    for (const alias of ["likesQuery", "BookmarkTimeline", "ListTimeline"]) {
      assert.equal(scope(sourceId, alias, variables), false);
    }
  }
});

test("canonical likes operation still requires exact account", () => {
  assert.equal(scope("likes", "Likes", {}), false);

  assert.equal(scope("likes", "Likes", { userId: "999" }), false);
});

test("canonical list operation still requires exact list", () => {
  assert.equal(
    scope("list:456", "ListLatestTweetsTimeline", {
      listId: "999",
    }),
    false,
  );
});

test("explicit mismatched account rejects every source", () => {
  for (const [sourceId, operation, variables] of sources) {
    assert.equal(
      scope(sourceId, operation, {
        ...variables,
        userId: "999",
      }),
      false,
    );
  }
});

test("invalid source identities cannot match operations", () => {
  for (const sourceId of [
    null,
    undefined,
    {},
    [],
    "",
    "list:",
    "list:abc",
    "home",
  ]) {
    assert.equal(captureKind(sourceId), null);

    assert.equal(matchesCaptureOperation(sourceId, "Likes"), false);
  }
});
