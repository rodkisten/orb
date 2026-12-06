import { DatabaseSync } from "node:sqlite";

export function openWorktreeStore(filename) {
  const db = new DatabaseSync(filename);

  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;

    CREATE TABLE IF NOT EXISTS worktrees (
      id TEXT PRIMARY KEY,
      project TEXT NOT NULL,
      repository TEXT NOT NULL,
      branch TEXT NOT NULL,
      base_sha TEXT NOT NULL,
      state TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS worktrees_project
      ON worktrees(project, updated_at);
  `);

  return {
    create(session) {
      db.prepare(
        `
        INSERT INTO worktrees (
          id, project, repository, branch,
          base_sha, state, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'creating', ?, ?)
      `,
      ).run(
        session.id,
        session.project,
        session.repository,
        session.branch,
        session.baseSha,
        Date.now(),
        Date.now(),
      );

      return this.get(session.id);
    },

    get(id) {
      return db.prepare("SELECT * FROM worktrees WHERE id=?").get(id) ?? null;
    },

    transition(id, from, to) {
      const result = db
        .prepare(
          `
        UPDATE worktrees
        SET state=?, updated_at=?
        WHERE id=? AND state=?
      `,
        )
        .run(to, Date.now(), id, from);

      if (result.changes !== 1) throw new Error("WORKTREE_STATE_CONFLICT");

      return this.get(id);
    },

    list() {
      return db
        .prepare(
          `
        SELECT * FROM worktrees
        ORDER BY updated_at DESC LIMIT 100
      `,
        )
        .all();
    },

    recoverable() {
      return db
        .prepare(
          `
        SELECT * FROM worktrees
        WHERE state IN ('creating', 'discarding')
        ORDER BY created_at ASC
      `,
        )
        .all();
    },

    activeCount(project) {
      return Number(
        db
          .prepare(
            `
        SELECT COUNT(*) AS count FROM worktrees
        WHERE project=?
          AND state IN (
            'creating', 'ready', 'discarding',
            'recovery_required', 'failed'
          )
      `,
          )
          .get(project).count,
      );
    },

    close() {
      db.close();
    },
  };
}
