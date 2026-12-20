import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openContractStore } from "./contract-store.mjs";
import { contractFingerprint } from "./contract-registry.mjs";
import { compareContracts } from "./contract-drift.mjs";

const base = {
  operation: "HomeTimeline",
  queryId: "first",
  endpoint: "https://x.com/graphql/first/HomeTimeline",
  method: "GET",
  variables: ["count"],
  features: [],
  responseSchema: {
    type: "object",
    fields: { data: { type: "number" } },
  },
};
const changed = {
  ...base,
  queryId: "second",
  endpoint: "https://x.com/graphql/second/HomeTimeline",
  variables: ["cursor"],
  responseSchema: {
    type: "object",
    fields: { data: { type: "string" } },
  },
};
const identity = { operation: "HomeTimeline", method: "GET" };

test("comparison reports request and sampled schema changes separately", () => {
  const diff = compareContracts(base, changed);
  assert.equal(diff.classification, "request-and-schema");
  assert.deepEqual(diff.variables.added, ["cursor"]);
  assert.deepEqual(diff.variables.removed, ["count"]);
  assert.deepEqual(diff.queryId, { before: "first", after: "second" });
  assert.deepEqual(diff.response.changes, [
    { path: ["data"], kind: "type", before: "number", after: "string" },
  ]);
  const { responseSchema, ...without } = base;
  assert.equal(
    compareContracts(base, without).classification,
    "schema-availability",
  );
  assert.equal(compareContracts(without, base).response.state, "unavailable");
  assert.equal(compareContracts(base, base).classification, "unchanged");
  assert.equal(compareContracts(base, { ...base, method: "POST" }), null);
});

test("A-A-B-A transitions are durable, monotonic at identical timestamps, and distinguish revisits", () => {
  const dir = mkdtempSync(join(tmpdir(), "prisma-drift-"));
  const path = join(dir, "contracts.sqlite");
  let store;
  try {
    store = openContractStore(path, { now: () => 1 });
    const a = store.observe(base);
    store.observe(base);
    const b = store.observe(changed);
    store.observe(base);
    assert.equal(store.snapshot().length, 2);
    const events = store.history(identity).entries;
    assert.deepEqual(
      events.map((row) => [row.from, row.to, row.revisited]),
      [
        [b, a, true],
        [a, b, false],
        [null, a, false],
      ],
    );
    assert.ok(events[0].id > events[1].id && events[1].id > events[2].id);
    assert.equal(store.historySummary().changes, 2);
    const diff = store.diff({ ...identity, from: a, to: b });
    assert.equal(diff.state, "ready");
    assert.equal(diff.changes.classification, "request-and-schema");
    store.close();
    store = openContractStore(path, { now: () => 1 });
    store.observe(base);
    assert.deepEqual(store.history(identity).entries, events);
    assert.throws(() => store.history({ ...identity, index: -1 }));
    assert.throws(() => store.diff({ ...identity, from: "bad", to: b }));
  } finally {
    store?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("bounded retention retains current fingerprint and historical summaries after version eviction", () => {
  const store = openContractStore(":memory:", {
    maxVersions: 1,
    maxTransitions: 2,
    maxOperations: 1,
    now: () => 1,
  });
  try {
    const a = store.observe(base);
    const b = store.observe(changed);
    store.observe(base);
    assert.equal(store.snapshot()[0].fingerprint, a);
    const entries = store.history(identity).entries;
    assert.equal(entries.length, 2);
    assert.equal(entries[0].changes.classification, "request-and-schema");
    assert.equal(
      store.diff({ ...identity, from: a, to: b }).state,
      "not-retained",
    );
    store.observe({
      ...base,
      operation: "Other",
      endpoint: "https://x.com/graphql/first/Other",
    });
    assert.equal(store.history(identity).total, 0);
    assert.equal(store.historySummary().transitions, 1);
  } finally {
    store.close();
  }
});

test("legacy database is opened without fabricating historical transitions", () => {
  const dir = mkdtempSync(join(tmpdir(), "prisma-drift-migrate-"));
  const path = join(dir, "contracts.sqlite");
  try {
    const db = new DatabaseSync(path);
    db.exec(`
      CREATE TABLE contracts (
        operation_key TEXT NOT NULL, fingerprint TEXT NOT NULL, contract_json TEXT NOT NULL,
        observations INTEGER NOT NULL DEFAULT 1, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL,
        PRIMARY KEY (operation_key, fingerprint)
      )
    `);
    db.prepare("INSERT INTO contracts VALUES (?, ?, ?, 3, 1, 2)").run(
      "GET:HomeTimeline",
      contractFingerprint(base),
      JSON.stringify(base),
    );
    db.close();
    const store = openContractStore(path);
    try {
      assert.equal(store.snapshot()[0].observations, 3);
      assert.equal(store.history(identity).total, 0);
      store.observe(base);
      assert.equal(store.snapshot()[0].observations, 4);
      assert.equal(store.history(identity).entries[0].from, null);
      store.observe(changed);
      assert.equal(store.historySummary().changes, 1);
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
