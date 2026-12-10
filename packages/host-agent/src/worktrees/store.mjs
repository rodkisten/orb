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

  const columns = db.prepare("PRAGMA table_info(worktrees)").all();

  if (!columns.some((column) => column.name === "operation_id")) {
    db.exec("ALTER TABLE worktrees ADD COLUMN operation_id TEXT");
  }

  if (!columns.some((column) => column.name === "pinned")) {
    db.exec("ALTER TABLE worktrees ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0");
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS worktrees_operation
    ON worktrees(project, operation_id)
    WHERE operation_id IS NOT NULL;
  `);

  return {
    findOperation(project, operationId) {
      return (
        db
          .prepare(
            `
        SELECT * FROM worktrees
        WHERE project=? AND operation_id=?
      `,
          )
          .get(project, operationId) ?? null
      );
    },

    create(session) {
      db.prepare(
        `
        INSERT INTO worktrees (
          id, project, repository, branch,
          base_sha, state, created_at, updated_at, operation_id
        ) VALUES (?, ?, ?, ?, ?, 'creating', ?, ?, ?)
      `,
      ).run(
        session.id,
        session.project,
        session.repository,
        session.branch,
        session.baseSha,
        Date.now(),
        Date.now(),
        session.operationId ?? null,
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

    setPinned(id, pinned) {
      const result = db.prepare(
        "UPDATE worktrees SET pinned=?, updated_at=? WHERE id=? AND state='ready'",
      ).run(pinned ? 1 : 0, Date.now(), id);
      if (result.changes !== 1) throw new Error("WORKTREE_NOT_READY");
      return this.get(id);
    },

    touch(id) {
      db.prepare(
        "UPDATE worktrees SET updated_at=? WHERE id=? AND state='ready'",
      ).run(Date.now(), id);
    },

    activeSessions() {
      return db.prepare(
        "SELECT * FROM worktrees WHERE state != 'discarded' ORDER BY updated_at ASC",
      ).all();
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
      const condition = project === undefined ? "" : "AND project=?";

      const statement = db.prepare(`
        SELECT COUNT(*) AS count FROM worktrees
        WHERE state IN (
          'creating', 'ready', 'discarding',
          'recovery_required', 'failed'
        )
        ${condition}
      `);

      const result =
        project === undefined ? statement.get() : statement.get(project);

      return Number(result.count);
    },

    close() {
      db.close();
    },
  };
}
