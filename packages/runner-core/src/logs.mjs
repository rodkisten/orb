import { DatabaseSync } from "node:sqlite";

const MAX_BYTES = 1024 * 1024;
const CHUNK_BYTES = 4096;

export function openLogs(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS log_chunks (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL,
      stream TEXT NOT NULL, data BLOB NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS log_job_seq ON log_chunks(job_id,seq);
    CREATE TABLE IF NOT EXISTS log_budget(job_id TEXT PRIMARY KEY, bytes INTEGER NOT NULL);
  `);
  // Additive migration: existing logs remain readable across upgrades.
  try {
    db.exec("ALTER TABLE log_chunks ADD COLUMN command_event TEXT");
  } catch (error) {
    if (!String(error.message).includes("duplicate column name")) throw error;
  }
  const metadata = (row) =>
    row.command_event ? JSON.parse(row.command_event) : {};
  const insert = db.prepare(
    "INSERT INTO log_chunks(job_id,stream,data,created_at,command_event) VALUES(?,?,?,?,?)",
  );
  return {
    command(jobId, event) {
      insert.run(
        jobId,
        "stderr",
        Buffer.alloc(0),
        Date.now(),
        JSON.stringify(event),
      );
    },
    append(jobId, stream, chunk, event) {
      if (!["stdout", "stderr"].includes(stream) || !Buffer.isBuffer(chunk))
        throw new Error("Invalid log chunk");
      db.exec("BEGIN IMMEDIATE");
      try {
        const used =
          db.prepare("SELECT bytes FROM log_budget WHERE job_id=?").get(jobId)
            ?.bytes ?? 0;
        const data = chunk.subarray(0, Math.max(0, MAX_BYTES - used));
        for (let offset = 0; offset < data.length; offset += CHUNK_BYTES)
          insert.run(
            jobId,
            stream,
            data.subarray(offset, offset + CHUNK_BYTES),
            Date.now(),
            event ? JSON.stringify(event) : null,
          );
        db.prepare(
          "INSERT INTO log_budget VALUES(?,?) ON CONFLICT(job_id) DO UPDATE SET bytes=excluded.bytes",
        ).run(jobId, used + data.length);
        db.exec("COMMIT");
        return { accepted: data.length, truncated: data.length < chunk.length };
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    tail(after, limit = 64) {
      if (
        !Number.isSafeInteger(after) ||
        after < 0 ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 64
      )
        throw new Error("Invalid cursor or limit");
      const rows =
        after === 0
          ? db
              .prepare("SELECT * FROM log_chunks ORDER BY seq DESC LIMIT ?")
              .all(limit)
              .reverse()
          : db
              .prepare(
                "SELECT * FROM log_chunks WHERE seq>? ORDER BY seq LIMIT ?",
              )
              .all(after, limit + 1);
      const events = rows.slice(0, limit).map((row) => ({
        ...metadata(row),
        seq: row.seq,
        jobId: row.job_id,
        stream: row.stream,
        encoding: "base64",
        data: Buffer.from(row.data).toString("base64"),
        createdAt: row.created_at,
      }));
      return {
        events,
        nextCursor: events.at(-1)?.seq ?? after,
        hasMore: rows.length > limit,
      };
    },
    read(jobId, after = 0, limit = 32) {
      if (
        !Number.isSafeInteger(after) ||
        after < 0 ||
        !Number.isInteger(limit) ||
        limit < 1 ||
        limit > 64
      )
        throw new Error("Invalid cursor or limit");
      const rows = db
        .prepare(
          "SELECT seq,job_id,stream,data,created_at,command_event FROM log_chunks WHERE job_id=? AND seq>? ORDER BY seq LIMIT ?",
        )
        .all(jobId, after, limit + 1);
      const events = rows.slice(0, limit).map((row) => ({
        ...metadata(row),
        seq: row.seq,
        jobId: row.job_id,
        stream: row.stream,
        encoding: "base64",
        data: Buffer.from(row.data).toString("base64"),
        createdAt: row.created_at,
      }));
      return {
        events,
        nextCursor: events.at(-1)?.seq ?? after,
        hasMore: rows.length > limit,
      };
    },
    close() {
      db.close();
    },
  };
}
