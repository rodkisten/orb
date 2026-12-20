import test from "node:test";
import assert from "node:assert/strict";

import {
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
  readFileSync,
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import { openDomMemory } from "./dom-memory.mjs";
import { createDomMemory } from "./dom-memory-runtime.mjs";
import { normalizeDomContract } from "./dom-contract.mjs";
import { selectors } from "./selector-registry.mjs";
import { createAsyncRegistry } from "./async-registry.mjs";

function fixture(overrides = {}) {
  return normalizeDomContract({
    ...Object.fromEntries(Object.keys(selectors).map((key) => [key, 0])),
    main: 1,
    article: 8,
    statusLinks: 15,
    articleGroups: 13,
    ...overrides,
  });
}

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), "prisma-dom-"));

  t.after(() =>
    rmSync(dir, {
      recursive: true,
      force: true,
    }),
  );

  return join(dir, "dom.sqlite");
}

function memory(t, options) {
  const db = openDomMemory(temporary(t), options);

  t.after(() => db.close());

  return db;
}

test("persists and reopens DOM contracts", (t) => {
  const path = temporary(t);

  let db = openDomMemory(path);

  db.observe(fixture());
  db.close();

  db = openDomMemory(path);

  t.after(() => db.close());

  assert.equal(db.summary().snapshots, 1);
  assert.equal(db.summary().observations, 1);
  assert.equal(statSync(path).mode & 0o777, 0o600);
});

test("deduplicates consecutive structural observations", (t) => {
  const db = memory(t);

  db.observe(fixture());
  db.observe(fixture({ article: 20 }));
  db.observe(fixture({ article: 30 }));

  assert.equal(db.summary().snapshots, 1);
  assert.equal(db.summary().observations, 3);
});

test("detects structural drift", (t) => {
  const db = memory(t);

  db.observe(fixture());

  const result = db.observe(
    fixture({
      tweet: 1,
      primaryColumn: 1,
    }),
  );

  assert.equal(result.changed, true);
  assert.equal(result.drift.changes.length, 2);
  assert.equal(db.diff().available, true);
});

test("preserves A-B-A structural transitions", (t) => {
  const db = memory(t);

  db.observe(fixture());
  db.observe(fixture({ tweet: 1 }));
  db.observe(fixture());

  assert.equal(db.summary().snapshots, 3);
  assert.equal(db.summary().fingerprints, 2);
});

test("retention preserves newest snapshots despite timestamp ties", (t) => {
  const db = memory(t, {
    maxSnapshots: 2,
    now: () => 100,
  });

  db.observe(fixture());
  db.observe(fixture({ tweet: 1 }));
  db.observe(fixture({ login: 1 }));

  const page = db.page();

  assert.equal(page.total, 2);
  assert.equal(page.entries[0].id, 3);
  assert.equal(page.entries[1].id, 2);
});

test("batch commits multiple structural observations", (t) => {
  const db = memory(t);

  const results = db.observeBatch([
    fixture(),
    fixture(),
    fixture({ tweet: 1 }),
  ]);

  assert.equal(results.length, 3);
  assert.equal(db.summary().snapshots, 2);
  assert.equal(db.summary().observations, 3);
});

test("failed transaction rolls back the complete batch", (t) => {
  let calls = 0;

  const db = memory(t, {
    now() {
      if (++calls === 2) {
        throw new Error("Synthetic failure");
      }

      return 100;
    },
  });

  assert.throws(() => db.observeBatch([fixture(), fixture({ tweet: 1 })]));

  assert.equal(db.summary().snapshots, 0);
});

test("rejects completely unavailable inspections", (t) => {
  const db = memory(t);

  assert.equal(db.observe({ counts: {} }), null);
  assert.equal(db.summary().snapshots, 0);
});

test("drops unknown fields and private scalar values", (t) => {
  const db = memory(t);

  db.observe({
    counts: {
      ...fixture().counts,
      privateValue: "PRIVATE_SENTINEL",
      tweet: "PRIVATE_SENTINEL",
    },
  });

  assert.equal(JSON.stringify(db.page()).includes("PRIVATE_SENTINEL"), false);
});

test("pagination remains bounded", (t) => {
  const db = memory(t);

  for (let i = 0; i < 25; i++) {
    db.observe(fixture({ tweet: i % 2 }));
  }

  assert.equal(db.page(0).entries.length, 10);
  assert.equal(db.page(2).entries.length, 5);
  assert.equal(db.page(3).entries.length, 0);
  assert.throws(() => db.page(-1));
});

test("corrupt memory is preserved without overwriting", (t) => {
  const path = temporary(t);

  writeFileSync(path, "CORRUPT_SENTINEL");

  const runtime = createDomMemory(path);

  t.after(() => runtime.close());

  assert.equal(runtime.health().state, "unavailable");

  assert.equal(readFileSync(path, "utf8"), "CORRUPT_SENTINEL");
});

test("two database connections preserve observations", (t) => {
  const path = temporary(t);

  const first = openDomMemory(path);
  const second = openDomMemory(path);

  t.after(() => {
    first.close();
    second.close();
  });

  first.observe(fixture());
  second.observe(fixture());
  first.observe(fixture({ tweet: 1 }));

  assert.equal(second.summary().observations, 3);
  assert.equal(second.summary().snapshots, 2);
});

test("worker exposes DOM memory and preserves FIFO ordering", async (t) => {
  const path = temporary(t);

  const registry = createAsyncRegistry(
    join(dirnameForTest(path), "network.sqlite"),
  );

  t.after(() => registry.close());

  registry.observeDom(fixture());
  registry.observeDom(fixture({ tweet: 1 }));

  const summary = await registry.domSummary();

  assert.equal(summary.state, "ready");
  assert.equal(summary.snapshots, 2);

  const page = await registry.domPage(0);

  assert.equal(page.entries.length, 2);

  const diff = await registry.domDiff();

  assert.equal(diff.available, true);
  assert.equal(diff.changed, true);
});

function dirnameForTest(path) {
  return join(path, "..");
}

test("worker accepts bounded transactional DOM batches", async (t) => {
  const path = temporary(t);

  const registry = createAsyncRegistry(
    join(dirnameForTest(path), "network.sqlite"),
  );

  t.after(() => registry.close());

  const result = await registry.observeDomBatch([
    fixture(),
    fixture(),
    fixture({ tweet: 1 }),
  ]);

  assert.equal(result.length, 3);

  const summary = await registry.domSummary();

  assert.equal(summary.snapshots, 2);
  assert.equal(summary.observations, 3);
});
