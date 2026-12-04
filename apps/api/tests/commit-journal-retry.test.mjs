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
