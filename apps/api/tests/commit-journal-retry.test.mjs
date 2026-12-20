import assert from "node:assert/strict";
import { test } from "node:test";
import { CommitJournal } from "../src/mcp/commit-journal.ts";

test("reprepare uses a conditional compare-and-swap on the prepared SHA", async () => {
  const observed = [];
  const db = {
    prepare(sql) {
      observed.push(sql);
      return {
        bind(...values) {
          observed.push(values);
          return { run: async () => ({ meta: { changes: 1 } }) };
        },
      };
    },
  };
  await new CommitJournal(db).reprepare(
    "repo:branch:op",
    "digest",
    "before",
    "after",
  );
  assert.match(observed[0], /state='prepared' AND commit_sha=\?/);
  assert.deepEqual(observed[1].slice(0, 1), ["after"]);
  assert.deepEqual(observed[1].slice(-3), [
    "repo:branch:op",
    "digest",
    "before",
  ]);
});

test("reprepare rejects stale or concurrently changed journal records", async () => {
  const db = {
    prepare: () => ({
      bind: () => ({ run: async () => ({ meta: { changes: 0 } }) }),
    }),
  };
  await assert.rejects(
    new CommitJournal(db).reprepare("key", "digest", "before", "after"),
    /ORB_QUALITY_GATE_REPREPARE_LIMIT_OR_CONFLICT/,
  );
});

test("only stale pending claims with no SHA are reclaimable by CAS", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const sqlite = new DatabaseSync(":memory:");
  try {
    sqlite.exec(
      "CREATE TABLE commit_operations(operation_key TEXT PRIMARY KEY,digest TEXT,state TEXT,commit_sha TEXT,updated_at INTEGER); INSERT INTO commit_operations VALUES('key','digest','pending',NULL,1000)",
    );
    const journal = new CommitJournal({
      prepare: (sql) => ({
        bind: (...args) => ({
          run: async () => ({
            meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) },
          }),
        }),
      }),
    });
    assert.equal(
      await journal.reclaimPreparation("key", "digest", 1000, 60999),
      false,
    );
    assert.equal(
      await journal.reclaimPreparation("key", "wrong", 1000, 61000),
      false,
    );
    assert.equal(
      await journal.reclaimPreparation("key", "digest", 1000, 61000),
      true,
    );
    assert.equal(
      await journal.reclaimPreparation("key", "digest", 1000, 62000),
      false,
    );
    sqlite.exec(
      "UPDATE commit_operations SET state='prepared',commit_sha='candidate' WHERE operation_key='key'",
    );
    assert.equal(
      await journal.reclaimPreparation("key", "digest", 61000, 121000),
      false,
    );
  } finally {
    sqlite.close();
  }
});
