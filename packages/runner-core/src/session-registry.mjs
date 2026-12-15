import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

export const SESSION_STATES = Object.freeze([
  "creating",
  "ready",
  "busy",
  "closing",
  "closed",
  "failed",
  "expired",
]);

const DEFAULT_TTL = 60 * 60 * 1000;
const MAX_TTL = 24 * 60 * 60 * 1000;

export function openSessionRegistry(
  path,
  { allowedRepositories = [], now = Date.now, maxSessions = 8 } = {},
) {
  if (!Number.isInteger(maxSessions) || maxSessions < 1)
    throw new Error("Invalid session limit");

  const allowed = new Set(allowedRepositories);
  const db = new DatabaseSync(path);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS developer_sessions (
      id TEXT PRIMARY KEY,
      repository TEXT NOT NULL,
      base_sha TEXT NOT NULL,
      state TEXT NOT NULL CHECK (
        state IN (
          'creating', 'ready', 'busy',
          'closing', 'closed', 'failed', 'expired'
        )
      ),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      ttl_ms INTEGER NOT NULL,
      lease_id TEXT,
      generation INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS developer_sessions_expiry
      ON developer_sessions(state, expires_at);

    CREATE INDEX IF NOT EXISTS developer_sessions_repository
      ON developer_sessions(repository, state);
  `);

  const get = (id) =>
    db
      .prepare(
        `
      SELECT * FROM developer_sessions WHERE id = ?
    `,
      )
      .get(id) ?? null;

  function transaction(fn) {
    db.exec("BEGIN IMMEDIATE");

    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  function create({ repository, sha, ttlMs = DEFAULT_TTL }) {
    if (!allowed.has(repository)) throw new Error("Repository not allowed");

    if (!/^[a-f0-9]{40}$/.test(sha ?? ""))
      throw new Error("Immutable base SHA required");

    if (!Number.isInteger(ttlMs) || ttlMs < 1000 || ttlMs > MAX_TTL)
      throw new Error("Invalid session TTL");

    return transaction(() => {
      const { count } = db
        .prepare(
          `
        SELECT COUNT(*) AS count
        FROM developer_sessions
        WHERE state != 'closed'
      `,
        )
        .get();

      if (count >= maxSessions) throw new Error("Session capacity exceeded");

      const id = randomUUID();
      const time = now();

      db.prepare(
        `
        INSERT INTO developer_sessions (
          id, repository, base_sha, state,
          created_at, updated_at, expires_at, ttl_ms
        ) VALUES (?, ?, ?, 'creating', ?, ?, ?, ?)
      `,
      ).run(id, repository, sha, time, time, time + ttlMs, ttlMs);

      return get(id);
    });
  }

  function markReady(id) {
    const time = now();

    const result = db
      .prepare(
        `
      UPDATE developer_sessions
      SET state = 'ready',
          updated_at = ?,
          expires_at = ? + ttl_ms
      WHERE id = ?
        AND state = 'creating'
        AND expires_at > ?
    `,
      )
      .run(time, time, id, time);

    if (result.changes !== 1) throw new Error("Session cannot become ready");

    return get(id);
  }

  function acquire(id) {
    const leaseId = randomUUID();
    const time = now();

    const result = db
      .prepare(
        `
      UPDATE developer_sessions
      SET state = 'busy',
          lease_id = ?,
          updated_at = ?,
          generation = generation + 1
      WHERE id = ?
        AND state = 'ready'
        AND expires_at > ?
    `,
      )
      .run(leaseId, time, id, time);

    if (result.changes !== 1) throw new Error("Session unavailable or busy");

    return {
      session: get(id),
      leaseId,
    };
  }

  function release(id, leaseId) {
    const time = now();

    const result = db
      .prepare(
        `
      UPDATE developer_sessions
      SET state = 'ready',
          lease_id = NULL,
          updated_at = ?,
          expires_at = ? + ttl_ms
      WHERE id = ?
        AND state = 'busy'
        AND lease_id = ?
    `,
      )
      .run(time, time, id, leaseId);

    if (result.changes !== 1) throw new Error("Invalid session lease");

    return get(id);
  }

  function failLease(id, leaseId) {
    const result = db
      .prepare(
        `
      UPDATE developer_sessions
      SET state = 'failed',
          lease_id = NULL,
          updated_at = ?
      WHERE id = ?
        AND state = 'busy'
        AND lease_id = ?
    `,
      )
      .run(now(), id, leaseId);

    if (result.changes !== 1) throw new Error("Invalid session lease");

    return get(id);
  }

  function beginClose(id) {
    const result = db
      .prepare(
        `
      UPDATE developer_sessions
      SET state = 'closing', updated_at = ?
      WHERE id = ?
        AND state IN (
          'ready', 'creating', 'expired', 'failed'
        )
    `,
      )
      .run(now(), id);

    if (result.changes !== 1) throw new Error("Session cannot close");

    return get(id);
  }

  function finishClose(id) {
    const result = db
      .prepare(
        `
      UPDATE developer_sessions
      SET state = 'closed',
          lease_id = NULL,
          updated_at = ?
      WHERE id = ? AND state = 'closing'
    `,
      )
      .run(now(), id);

    if (result.changes !== 1) throw new Error("Session is not closing");

    return get(id);
  }

  function expire() {
    const time = now();

    return db
      .prepare(
        `
      UPDATE developer_sessions
      SET state = 'expired', updated_at = ?
      WHERE state IN ('ready', 'creating')
        AND expires_at <= ?
      RETURNING *
    `,
      )
      .all(time, time);
  }

  function recoverInterrupted() {
    return db
      .prepare(
        `
      UPDATE developer_sessions
      SET state = 'failed',
          lease_id = NULL,
          updated_at = ?
      WHERE state IN ('creating', 'busy')
      RETURNING *
    `,
      )
      .all(now());
  }

  function list({ repository } = {}) {
    if (repository !== undefined) {
      if (!allowed.has(repository)) throw new Error("Repository not allowed");

      return db
        .prepare(
          `
        SELECT * FROM developer_sessions
        WHERE repository = ?
        ORDER BY created_at DESC
      `,
        )
        .all(repository);
    }

    return db
      .prepare(
        `
      SELECT * FROM developer_sessions
      ORDER BY created_at DESC
    `,
      )
      .all();
  }

  return {
    create,
    get,
    list,
    markReady,
    acquire,
    release,
    failLease,
    beginClose,
    finishClose,
    expire,
    recoverInterrupted,
    close: () => db.close(),
  };
}
