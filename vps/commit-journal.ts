import { DatabaseSync } from "node:sqlite";
import type {
  CommitJournalStore,
  CommitOperation,
} from "../core/github/commit-journal-contract";

export class SqliteCommitJournal implements CommitJournalStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS commit_operations (
        operation_key TEXT PRIMARY KEY,
        digest TEXT NOT NULL,
        state TEXT NOT NULL CHECK(state IN ('pending','prepared','published')),
        commit_sha TEXT,
        updated_at INTEGER NOT NULL
      );
    `);
  }

  async claim(key: string, digest: string) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = this.db
        .prepare(
          "INSERT INTO commit_operations(operation_key,digest,state,updated_at) VALUES(?,?,'pending',?) ON CONFLICT(operation_key) DO NOTHING",
        )
        .run(key, digest, Date.now());
      const row = this.db
        .prepare(
          "SELECT digest,state,commit_sha FROM commit_operations WHERE operation_key=?",
        )
        .get(key) as CommitOperation | undefined;
      if (!row) throw new Error("Journal unavailable");
      this.db.exec("COMMIT");
      return { acquired: Number(result.changes) === 1, row };
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  async record(
    key: string,
    digest: string,
    sha: string,
    state: "prepared" | "published",
  ) {
    const result = this.db
      .prepare(
        "UPDATE commit_operations SET commit_sha=?,state=?,updated_at=? WHERE operation_key=? AND digest=? AND (commit_sha IS NULL OR commit_sha=?) AND (state != 'published' OR ? = 'published')",
      )
      .run(sha, state, Date.now(), key, digest, sha, state);
    if (Number(result.changes) !== 1) throw new Error("Journal update failed");
  }

  close() {
    this.db.close();
  }
}
