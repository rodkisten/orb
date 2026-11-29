import { DatabaseSync } from "node:sqlite";
import type { CommitJournalStore, CommitOperation } from "../core/github/commit-journal-contract";

export function openCommitJournal(path: string): CommitJournalStore & { close(): void } {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
  db.exec(`CREATE TABLE IF NOT EXISTS commit_journal (
    key TEXT PRIMARY KEY, digest TEXT NOT NULL,
    state TEXT NOT NULL, commit_sha TEXT
  )`);
  const insert = db.prepare("INSERT OR IGNORE INTO commit_journal (key,digest,state) VALUES (?,?,'claimed')");
  const select = db.prepare("SELECT digest,state,commit_sha FROM commit_journal WHERE key = ?");
  const update = db.prepare("UPDATE commit_journal SET commit_sha=?,state=? WHERE key=? AND digest=? AND (state='claimed' OR (state='prepared' AND commit_sha=?) OR (state=? AND commit_sha=?))");
  return {
    async claim(key, digest) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const acquired = Number(insert.run(key, digest).changes) === 1;
        const row = select.get(key) as CommitOperation | undefined;
        if (!row) throw new Error("Journal claim missing");
        db.exec("COMMIT");
        return { acquired, row };
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    async record(key, digest, sha, state) {
      if (Number(update.run(sha, state, key, digest, sha, state, sha).changes) !== 1)
        throw new Error("Journal record conflict");
    },
    close() { db.close(); },
  };
}
