import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { validatePatch } from "./patch-validation.mjs";
import { MAX_PATCH_BYTES } from "./patch-artifact.mjs";

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

const digest = (payload) => createHash("sha256").update(payload).digest("hex");

function assertId(id) {
  if (typeof id !== "string" || !UUID.test(id))
    throw new Error("Invalid session identity");
}

function assertGeneration(generation) {
  if (!Number.isSafeInteger(generation) || generation < 0)
    throw new Error("Invalid checkpoint generation");
}

export function openSessionCheckpoints(
  path,
  {
    retention = 5,
    maxBytes = MAX_PATCH_BYTES,
    maxTotalBytes = 320 * 1024 * 1024,
    now = Date.now,
  } = {},
) {
  if (!Number.isSafeInteger(retention) || retention < 1 || retention > 20)
    throw new Error("Invalid checkpoint retention");

  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > MAX_PATCH_BYTES
  )
    throw new Error("Invalid checkpoint size limit");

  if (!Number.isSafeInteger(maxTotalBytes) || maxTotalBytes < maxBytes)
    throw new Error("Invalid checkpoint storage budget");

  const db = new DatabaseSync(path);

  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS session_checkpoint_heads (
      session_id TEXT PRIMARY KEY,
      generation INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS session_checkpoints (
      session_id TEXT NOT NULL,
      generation INTEGER NOT NULL,
      base_sha TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      payload BLOB NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (session_id, generation),
      FOREIGN KEY (session_id)
        REFERENCES session_checkpoint_heads(session_id)
        ON DELETE CASCADE
    );
  `);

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

  function usage() {
    const result = db
      .prepare(
        `
      SELECT
        COUNT(*) AS checkpoints,
        COALESCE(SUM(bytes), 0) AS bytes
      FROM session_checkpoints
    `,
      )
      .get();

    return {
      ...result,
      maxTotalBytes,
    };
  }

  function head(id) {
    assertId(id);

    return (
      db
        .prepare(
          `
      SELECT generation
      FROM session_checkpoint_heads
      WHERE session_id = ?
    `,
        )
        .get(id)?.generation ?? 0
    );
  }

  function read(id, generation = head(id)) {
    assertId(id);
    assertGeneration(generation);

    if (generation === 0) return null;

    const row = db
      .prepare(
        `
      SELECT *
      FROM session_checkpoints
      WHERE session_id = ? AND generation = ?
    `,
      )
      .get(id, generation);

    if (!row) return null;

    const payload = Buffer.from(row.payload);

    if (payload.length !== row.bytes || digest(payload) !== row.sha256)
      throw new Error("Checkpoint integrity mismatch");

    return {
      ...row,
      payload,
    };
  }

  function history(id) {
    assertId(id);

    return db
      .prepare(
        `
      SELECT
        session_id,
        generation,
        base_sha,
        sha256,
        bytes,
        created_at
      FROM session_checkpoints
      WHERE session_id = ?
      ORDER BY generation DESC
    `,
      )
      .all(id);
  }

  async function publish({ sessionId, baseSha, expectedGeneration, payload }) {
    assertId(sessionId);
    assertGeneration(expectedGeneration);

    if (!/^[a-f0-9]{40}$/.test(baseSha ?? ""))
      throw new Error("Immutable base SHA required");

    if (!Buffer.isBuffer(payload))
      throw new Error("Checkpoint must be a buffer");

    if (payload.length > maxBytes)
      throw new Error("Checkpoint size limit exceeded");

    // Copy before asynchronous validation to prevent mutation.
    const snapshot = Buffer.from(payload);

    await validatePatch(snapshot);

    return transaction(() => {
      const current = head(sessionId);

      if (current !== expectedGeneration)
        throw new Error("Checkpoint generation conflict");

      const previous = read(sessionId, current);

      if (current > 0 && !previous) throw new Error("Checkpoint head missing");

      if (previous && previous.base_sha !== baseSha)
        throw new Error("Checkpoint base SHA mismatch");

      const generation = current + 1;

      assertGeneration(generation);

      db.prepare(
        `
        INSERT INTO session_checkpoint_heads (
          session_id, generation
        ) VALUES (?, ?)
        ON CONFLICT(session_id)
        DO UPDATE SET generation = excluded.generation
      `,
      ).run(sessionId, generation);

      const sha256 = digest(snapshot);
      const createdAt = now();

      db.prepare(
        `
        INSERT INTO session_checkpoints (
          session_id,
          generation,
          base_sha,
          sha256,
          bytes,
          payload,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `,
      ).run(
        sessionId,
        generation,
        baseSha,
        sha256,
        snapshot.length,
        snapshot,
        createdAt,
      );

      db.prepare(
        `
        DELETE FROM session_checkpoints
        WHERE session_id = ?
          AND generation NOT IN (
            SELECT generation
            FROM session_checkpoints
            WHERE session_id = ?
            ORDER BY generation DESC
            LIMIT ?
          )
      `,
      ).run(sessionId, sessionId, retention);

      if (usage().bytes > maxTotalBytes)
        throw new Error("Checkpoint storage budget exceeded");

      return {
        sessionId,
        generation,
        baseSha,
        sha256,
        bytes: snapshot.length,
        createdAt,
      };
    });
  }

  async function rollback({ sessionId, generation, expectedGeneration }) {
    const checkpoint = read(sessionId, generation);

    if (!checkpoint) throw new Error("Checkpoint not found");

    return publish({
      sessionId,
      baseSha: checkpoint.base_sha,
      expectedGeneration,
      payload: checkpoint.payload,
    });
  }

  function remove(id) {
    assertId(id);

    return transaction(
      () =>
        db
          .prepare(
            `
        DELETE FROM session_checkpoint_heads
        WHERE session_id = ?
      `,
          )
          .run(id).changes === 1,
    );
  }

  return {
    head,
    read,
    history,
    usage,
    publish,
    rollback,
    remove,
    close: () => db.close(),
  };
}
