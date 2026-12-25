import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SqliteCommitJournal } from './commit-journal';

test('journal claims once and prevents conflicting or regressive writes', async () => {
  const journal = new SqliteCommitJournal(':memory:');
  try {
    assert.equal((await journal.claim('key', 'digest')).acquired, true);
    assert.equal((await journal.claim('key', 'other')).acquired, false);
    await assert.rejects(journal.record('key', 'other', 'sha', 'prepared'));
    await journal.record('key', 'digest', 'sha', 'prepared');
    await journal.record('key', 'digest', 'sha', 'published');
    await assert.rejects(journal.record('key', 'digest', 'sha', 'prepared'));
    assert.equal((await journal.claim('key', 'digest')).row.state, 'published');
  } finally {
    journal.close();
  }
});
