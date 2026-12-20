import test from "node:test";
import assert from "node:assert/strict";

import { selectors } from "./selector-registry.mjs";
import { normalizeDomContract } from "./dom-contract.mjs";
import { domFingerprint, compareDomContracts } from "./dom-fingerprint.mjs";

import { classifyEvidence } from "./confidence-engine.mjs";

import { inspectSemanticDom } from "./semantic-engine.mjs";

function fixture(overrides = {}) {
  return normalizeDomContract({
    ...Object.fromEntries(Object.keys(selectors).map((key) => [key, 0])),
    ...overrides,
  });
}

// Synthetic counts derived from the observed structural report.
const semantic = {
  main: 1,
  article: 8,
  navigation: 1,
  region: 2,
  statusLinks: 15,
  articleGroups: 13,
  home: 3,
  notifications: 1,
  lists: 1,
  compose: 1,
  x3Root: 1,
};

test("recognizes semantic timeline without legacy test IDs", () => {
  const result = classifyEvidence(fixture(semantic));

  assert.equal(result.timeline, "semantic");
  assert.equal(result.classification, "semantic-timeline");
  assert.equal(result.authentication, "probable");
  assert.equal(result.evidence.nativeAccount, false);
});

test("public articles alone do not establish authentication", () => {
  const result = classifyEvidence(
    fixture({
      main: 1,
      article: 8,
      statusLinks: 15,
      articleGroups: 13,
    }),
  );

  assert.equal(result.timeline, "semantic");
  assert.equal(result.authentication, "unconfirmed");
});

test("login markers override probable authentication", () => {
  const result = classifyEvidence(
    fixture({
      ...semantic,
      login: 1,
    }),
  );

  assert.equal(result.authentication, "login-ui-observed");
});

test("contradictory account and login markers remain conflicting", () => {
  const result = classifyEvidence(
    fixture({
      ...semantic,
      accountSwitcher: 1,
      password: 1,
    }),
  );

  assert.equal(result.authentication, "conflicting");
});

test("native account marker is explicitly identified", () => {
  const result = classifyEvidence(
    fixture({
      accountSwitcher: 1,
      primaryColumn: 1,
      tweet: 1,
    }),
  );

  assert.equal(result.timeline, "native");
  assert.equal(result.authentication, "native-account-marker-observed");
});

test("unavailable blocker probes prevent native account classification", () => {
  const result = classifyEvidence(
    fixture({
      accountSwitcher: 1,
      login: null,
    }),
  );

  assert.equal(result.authentication, "unconfirmed");
});

test("fingerprint is independent of article count", () => {
  assert.equal(
    domFingerprint(fixture(semantic)),
    domFingerprint(
      fixture({
        ...semantic,
        article: 20,
        statusLinks: 50,
      }),
    ),
  );
});

test("fingerprint detects structural changes", () => {
  const before = fixture(semantic);
  const after = fixture({
    ...semantic,
    tweet: 1,
    primaryColumn: 1,
  });

  assert.notEqual(domFingerprint(before), domFingerprint(after));

  const diff = compareDomContracts(before, after);

  assert.equal(diff.changed, true);
  assert.equal(diff.changes.length, 2);
});

test("unavailable probes differ from absent markers", () => {
  const before = fixture({ article: null });
  const after = fixture({ article: 0 });

  assert.deepEqual(compareDomContracts(before, after).changes, [
    {
      marker: "article",
      kind: "availability-changed",
    },
  ]);
});

test("contract drops unknown fields and bounds counts", () => {
  const contract = normalizeDomContract({
    article: 999999,
    main: -1,
    tweet: "SECRET",
    privateKey: "SECRET",
  });

  assert.equal(contract.counts.article, 1000);
  assert.equal(contract.counts.main, null);
  assert.equal(contract.counts.tweet, null);
  assert.equal(JSON.stringify(contract).includes("SECRET"), false);
});

test("CDP inspection uses only fixed read-only selectors", async () => {
  const calls = [];

  const cdp = {
    async send(method, params) {
      calls.push(method);

      if (method === "DOM.getDocument") {
        return { root: { nodeId: 1 } };
      }

      assert.equal(method, "DOM.querySelectorAll");

      const key = Object.keys(selectors).find(
        (name) => selectors[name] === params.selector,
      );

      assert.ok(key);

      return {
        nodeIds: Array.from(
          { length: semantic[key] ?? 0 },
          (_, index) => index + 100,
        ),
      };
    },
  };

  const result = await inspectSemanticDom(cdp);

  assert.equal(result.timeline, "semantic");
  assert.equal(result.authentication, "probable");

  assert.ok(
    calls.every((method) =>
      ["DOM.getDocument", "DOM.querySelectorAll"].includes(method),
    ),
  );

  assert.match(result.fingerprint, /^[a-f0-9]{64}$/);
});

test("failed selectors are reported as unavailable", async () => {
  const cdp = {
    async send(method) {
      if (method === "DOM.getDocument") {
        return { root: { nodeId: 1 } };
      }

      throw new Error("PRIVATE_BROWSER_ERROR");
    },
  };

  const result = await inspectSemanticDom(cdp);

  assert.equal(result.authentication, "unconfirmed");
  assert.equal(
    result.evidence.unavailableMarkers,
    Object.keys(selectors).length,
  );

  assert.equal(JSON.stringify(result).includes("PRIVATE_BROWSER_ERROR"), false);
});
