import { test } from "node:test";
import assert from "node:assert/strict";
import { openCommitJournal } from "./commit-journal.ts";

test("claim is exclusive and publication cannot be downgraded", async () => {
  const journal = openCommitJournal(":memory:");
  try {
    assert.equal((await journal.claim("key", "digest")).acquired, true);
    assert.equal((await journal.claim("key", "other")).acquired, false);
    await assert.rejects(journal.record("key", "other", "sha", "prepared"));
    await journal.record("key", "digest", "sha", "prepared");
    await journal.record("key", "digest", "sha", "published");
    await assert.rejects(journal.record("key", "digest", "sha", "prepared"));
    assert.equal((await journal.claim("key", "digest")).row.state, "published");
  } finally {
    journal.close();
  }
});
