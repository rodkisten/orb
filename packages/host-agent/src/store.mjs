import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

export function openHostStore(filename, projects) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      project TEXT NOT NULL,
      recipe TEXT NOT NULL,
      state TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      finished_at INTEGER,
      result TEXT
    );
    CREATE INDEX IF NOT EXISTS host_jobs_state ON jobs(state, created_at);
    CREATE TABLE IF NOT EXISTS logs (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL,
      stream TEXT NOT NULL,
      data BLOB NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS host_logs_job ON logs(job_id, seq);
  `);
  if (
    !db
      .prepare("PRAGMA table_info(jobs)")
      .all()
      .some((column) => column.name === "mode")
  )
    db.exec("ALTER TABLE jobs ADD COLUMN mode TEXT NOT NULL DEFAULT 'synced'");
  if (
    !db
      .prepare("PRAGMA table_info(jobs)")
      .all()
      .some((column) => column.name === "exec_payload")
  )
    db.exec("ALTER TABLE jobs ADD COLUMN exec_payload TEXT");
  return {
    hasActiveProjectJobs(project) {
      return Boolean(
        db
          .prepare(
            "SELECT 1 FROM jobs WHERE project=? AND state IN ('queued','running') LIMIT 1",
          )
          .get(project),
      );
    },
    listExec() {
      return db
        .prepare(
          "SELECT id,project,state,created_at,started_at,finished_at FROM jobs WHERE recipe='exec' ORDER BY created_at DESC LIMIT 100",
        )
        .all();
    },
    enqueue(input) {
      if (!projects.has(input.project)) throw new Error("Project not allowed");
      const id = randomUUID();
      db.prepare(
        "INSERT INTO jobs(id,project,recipe,state,created_at,mode,exec_payload) VALUES(?,?,?,'queued',?,?,?)",
      ).run(
        id,
        input.project,
        input.recipe,
        Date.now(),
        input.mode ?? "synced",
        input.exec ? JSON.stringify(input.exec) : null,
      );
      return id;
    },
    claim() {
      return (
        db
          .prepare(
            "UPDATE jobs SET state='running',started_at=? WHERE id=(SELECT id FROM jobs WHERE state='queued' ORDER BY created_at,rowid LIMIT 1) AND state='queued' RETURNING *",
          )
          .get(Date.now()) ?? null
      );
    },
    finish(id, result) {
      if (!["succeeded", "failed", "canceled"].includes(result.status))
        throw new Error("Invalid terminal state");
      const payload = JSON.stringify(result);
      if (Buffer.byteLength(payload) > 1024 * 1024)
        throw new Error("Result too large");
      return (
        db
          .prepare(
            "UPDATE jobs SET state=?,result=?,finished_at=?,exec_payload=NULL WHERE id=? AND state='running'",
          )
          .run(result.status, payload, Date.now(), id).changes === 1
      );
    },
    cancelQueued(id) {
      return (
        db
          .prepare(
            "UPDATE jobs SET state='canceled',finished_at=?,result=?,exec_payload=NULL WHERE id=? AND state='queued'",
          )
          .run(
            Date.now(),
            JSON.stringify({
              status: "canceled",
              reason: "canceled_while_queued",
            }),
            id,
          ).changes === 1
      );
    },
    recoverInterrupted() {
      return db
        .prepare(
          "UPDATE jobs SET state='failed',finished_at=?,result=?,exec_payload=NULL WHERE state='running'",
        )
        .run(
          Date.now(),
          JSON.stringify({
            status: "failed",
            reason: "host_agent_interrupted",
          }),
        ).changes;
    },
    append(id, stream, chunk) {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      db.prepare(
        "INSERT INTO logs(job_id,stream,data,created_at) VALUES(?,?,?,?)",
      ).run(id, stream, data, Date.now());
    },
    readLogs(id, after = 0, limit = 64) {
      const bounded = Math.min(Math.max(limit, 1), 128);
      const rows = db
        .prepare(
          "SELECT seq,stream,data,created_at FROM logs WHERE job_id=? AND seq>? ORDER BY seq LIMIT ?",
        )
        .all(id, after, bounded);
      return {
        events: rows.map((row) => ({
          seq: row.seq,
          stream: row.stream,
          encoding: "base64",
          data: Buffer.from(row.data).toString("base64"),
          createdAt: row.created_at,
        })),
        nextCursor: rows.length ? rows.at(-1).seq : after,
        hasMore: rows.length === bounded,
      };
    },
    get(id) {
      return db.prepare("SELECT * FROM jobs WHERE id=?").get(id) ?? null;
    },
    close() {
      db.close();
    },
  };
}
