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

    CREATE TABLE IF NOT EXISTS worktree_validations (
      session_id TEXT PRIMARY KEY,
      fingerprint TEXT NOT NULL,
      validated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS worktree_leases (
      session_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      PRIMARY KEY (session_id, job_id)
    );

    CREATE INDEX IF NOT EXISTS worktrees_project
      ON worktrees(project, updated_at);
  `);

  const columns = db.prepare("PRAGMA table_info(worktrees)").all();

  if (!columns.some((column) => column.name === "operation_id")) {
    db.exec("ALTER TABLE worktrees ADD COLUMN operation_id TEXT");
  }

  if (!columns.some((column) => column.name === "pinned")) {
    db.exec(
      "ALTER TABLE worktrees ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0",
    );
  }

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS worktrees_operation
    ON worktrees(project, operation_id)
    WHERE operation_id IS NOT NULL;
  `);

  return {
    recordValidation(id, fingerprint) {
      const result = db
        .prepare(`
        INSERT INTO worktree_validations (session_id, fingerprint, validated_at)
        SELECT id, ?, ? FROM worktrees WHERE id=? AND state='ready'
        ON CONFLICT(session_id) DO UPDATE SET fingerprint=excluded.fingerprint, validated_at=excluded.validated_at
      `)
        .run(fingerprint, Date.now(), id);
      if (result.changes !== 1) throw new Error("WORKTREE_NOT_READY");
    },

    clearValidation(id) {
      db.prepare("DELETE FROM worktree_validations WHERE session_id=?").run(id);
    },

    validation(id) {
      return (
        db
          .prepare("SELECT * FROM worktree_validations WHERE session_id=?")
          .get(id) ?? null
      );
    },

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

    renewLease(id, jobId, ttlMs, now = Date.now()) {
      if (
        typeof jobId !== "string" ||
        !jobId.trim() ||
        !Number.isSafeInteger(ttlMs) ||
        ttlMs <= 0 ||
        !Number.isSafeInteger(now + ttlMs)
      )
        throw new Error("INVALID_LEASE");
      const result = db
        .prepare(`
        INSERT INTO worktree_leases (session_id, job_id, expires_at)
        SELECT id, ?, ? FROM worktrees WHERE id=? AND state='ready'
        ON CONFLICT(session_id, job_id) DO UPDATE SET expires_at=excluded.expires_at
      `)
        .run(jobId, now + ttlMs, id);
      if (result.changes !== 1) throw new Error("WORKTREE_NOT_READY");
      this.touch(id);
    },

    releaseLease(id, jobId) {
      db.prepare(
        "DELETE FROM worktree_leases WHERE session_id=? AND job_id=?",
      ).run(id, jobId);
      this.touch(id);
    },

    leases(id) {
      return db
        .prepare("SELECT * FROM worktree_leases WHERE session_id=?")
        .all(id);
    },

    setPinned(id, pinned) {
      const result = db
        .prepare(
          "UPDATE worktrees SET pinned=?, updated_at=? WHERE id=? AND state='ready'",
        )
        .run(pinned ? 1 : 0, Date.now(), id);
      if (result.changes !== 1) throw new Error("WORKTREE_NOT_READY");
      return this.get(id);
    },

    touch(id) {
      db.prepare(
        "UPDATE worktrees SET updated_at=? WHERE id=? AND state='ready'",
      ).run(Date.now(), id);
    },

    activeSessions() {
      return db
        .prepare(
          "SELECT * FROM worktrees WHERE state != 'discarded' ORDER BY updated_at ASC",
        )
        .all();
    },

    recoverable() {
      return db
        .prepare(
          `
        SELECT * FROM worktrees
        WHERE state IN (
          'creating', 'discarding', 'ready',
          'recovery_required', 'failed'
        )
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
