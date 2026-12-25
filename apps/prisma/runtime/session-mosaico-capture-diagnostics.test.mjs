import test from "node:test";
import assert from "node:assert/strict";

import {
  summarizeReadiness,
  createReadinessReporter,
} from "./session-mosaico-capture-diagnostics.mjs";

import { classifyCaptureRoute } from "./session-mosaico-capture-dom.mjs";

import { serializeCaptureDocumentExpression } from "./session-mosaico-capture-adapter.mjs";

import { captureSelectors } from "./session-mosaico-capture-selectors.mjs";

test("dedicated bookmarks route does not require selected tab", () => {
  assert.deepEqual(classifyCaptureRoute("/i/bookmarks"), {
    kind: "bookmarks",
    confirmed: true,
  });
});

test("generic history still requires source evidence", () => {
  assert.equal(classifyCaptureRoute("/i/history").confirmed, false);
});

test("diagnostics do not expose account identifiers or page text", () => {
  const result = summarizeReadiness(
    "list:123456789",
    {
      pathname: "/private-user/likes",
      articleCount: 4,
      permalinkCount: 3,
      ready: true,
    },
    {
      identityVerified: true,
      routeVerified: true,
      contentState: "content",
    },
  );

  assert.equal(result.sourceKind, "list");
  assert.equal(result.articleCount, 4);
  assert.equal(result.permalinkCount, 3);
  assert.equal(result.identityVerified, true);

  const serialized = JSON.stringify(result);

  assert.equal(serialized.includes("123456789"), false);
  assert.equal(serialized.includes("private-user"), false);
});

test("reporter suppresses duplicate observations", () => {
  const events = [];

  const report = createReadinessReporter("likes", (event) =>
    events.push(event),
  );

  const state = {
    identityVerified: true,
    routeVerified: true,
    contentState: "pending",
  };

  report({ articleCount: 0 }, state);
  report({ articleCount: 0 }, state);
  report({ articleCount: 1 }, state);

  assert.equal(events.length, 2);
});

test("diagnostics failures are isolated", () => {
  const report = createReadinessReporter("likes", () => {
    throw new Error("SINK_UNAVAILABLE");
  });

  assert.doesNotThrow(() => report({}, {}));
});

test("serialized browser inspection uses shared article vocabulary", () => {
  const article = {
    closest: () => null,
    querySelector: () => ({}),
  };

  const root = {
    scrollTop: 0,
    scrollHeight: 1000,
    getBoundingClientRect: () => ({
      left: 0,
      top: 0,
      width: 800,
      height: 600,
    }),
  };

  const main = {
    querySelectorAll: (selector) =>
      selector === captureSelectors.article ? [article] : [],
    querySelector: () => null,
  };

  const document = {
    scrollingElement: root,
    body: article,
    readyState: "complete",
    querySelector: (selector) =>
      selector === '[data-testid="primaryColumn"]' ? main : null,
    querySelectorAll: () => [],
  };

  const execute = new Function(
    "document",
    "location",
    "innerWidth",
    "innerHeight",
    "getComputedStyle",
    "selectors",
    "return " + serializeCaptureDocumentExpression() + ";",
  );

  const result = execute(
    document,
    {
      origin: "https://x.com",
      pathname: "/i/bookmarks",
    },
    800,
    600,
    () => ({ overflowY: "visible" }),
    captureSelectors,
  );

  assert.equal(result.articleCount, 1);
  assert.equal(result.permalinkCount, 1);
  assert.equal(result.ready, true);
});
