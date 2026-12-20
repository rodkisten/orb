import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeContract,
  contractFingerprint,
  createContractRegistry,
} from "./contract-registry.mjs";

const sample = {
  operation: "HomeTimeline",
  queryId: "abc",
  endpoint: "https://x.com/graphql/abc/HomeTimeline",
  method: "GET",
  variables: ["count", "cursor"],
  features: ["enabled"],
};

test("canonical fingerprints ignore key order and duplicates", () => {
  assert.equal(
    contractFingerprint(sample),
    contractFingerprint({
      ...sample,
      variables: ["cursor", "count", "cursor"],
    }),
  );
});

test("rejects unsupported origins and credentials", () => {
  for (const endpoint of [
    "https://example.com/graphql/abc/HomeTimeline",
    "https://x.com.evil.test/graphql/abc/HomeTimeline",
    "http://x.com/graphql/abc/HomeTimeline",
    "https://user:pass@x.com/graphql/abc/HomeTimeline",
    "https://x.com:8443/graphql/abc/HomeTimeline",
  ]) {
    assert.equal(
      normalizeContract({
        ...sample,
        endpoint,
      }),
      null,
    );
  }
});

test("discards query parameters and unknown fields", () => {
  const normalized = normalizeContract({
    ...sample,
    endpoint: sample.endpoint + "?token=private-value",
    headers: { authorization: "private-value" },
    cookies: ["private-value"],
    payload: { id: "private-value" },
  });

  assert.doesNotMatch(
    JSON.stringify(normalized),
    /private-value|authorization|cookies|payload/,
  );
});

test("deduplicates observations and detects structural drift", () => {
  const registry = createContractRegistry();
  const first = registry.observe(sample);
  const second = registry.observe(sample);
  const third = registry.observe({
    ...sample,
    variables: ["count"],
  });

  assert.equal(first.known, false);
  assert.equal(second.known, true);
  assert.equal(second.drift, false);
  assert.equal(third.drift, true);
  assert.equal(third.revision, 2);

  const versions = registry.snapshot().operations[0].versions;
  assert.equal(versions.length, 2);
  assert.equal(versions[0].observations, 2);
});

test("bounds operations and versions", () => {
  const registry = createContractRegistry({
    maxOperations: 1,
    maxVersions: 2,
  });

  for (let index = 0; index < 10; index++) {
    registry.observe({
      ...sample,
      variables: [`field${index}`],
    });
  }

  assert.equal(registry.snapshot().operations[0].versions.length, 2);

  registry.observe({
    ...sample,
    operation: "Other",
    endpoint: "https://x.com/graphql/abc/Other",
  });

  assert.equal(registry.snapshot().operations.length, 1);
});

test("snapshots cannot mutate registry state", () => {
  const registry = createContractRegistry();
  registry.observe(sample);
  registry.snapshot().operations.length = 0;
  assert.equal(registry.snapshot().operations.length, 1);
});

test("invalid limits are rejected", () => {
  for (const maxOperations of [0, -1, NaN, Infinity]) {
    assert.throws(() => createContractRegistry({ maxOperations }));
  }
});
