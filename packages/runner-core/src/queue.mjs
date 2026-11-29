import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { createExecutionPlan } from "./index.mjs";

export function openQueue(filename, allowedRepositories) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY, repository TEXT NOT NULL, sha TEXT NOT NULL,
      task TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL,
      started_at INTEGER, finished_at INTEGER, result TEXT
    );
    CREATE INDEX IF NOT EXISTS jobs_state ON jobs(state, created_at);
  `);
  return {
    enqueue(input) {
      const plan = createExecutionPlan(input, allowedRepositories);
      const id = randomUUID();
      db.prepare(
        "INSERT INTO jobs(id,repository,sha,task,state,created_at) VALUES(?,?,?,?,'queued',?)",
      ).run(id, plan.repository, plan.sha, plan.task, Date.now());
      return id;
    },
    claim() {
      return (
        db
          .prepare(
            "UPDATE jobs SET state='running',started_at=? WHERE id=(SELECT id FROM jobs WHERE state='queued' ORDER BY created_at,id LIMIT 1) AND state='queued' RETURNING *",
          )
          .get(Date.now()) ?? null
      );
    },
    finish(id, result) {
      if (
        !["succeeded", "failed", "timed_out", "canceled"].includes(
          result.status,
        )
      )
        throw new Error("Invalid terminal state");
      const payload = JSON.stringify(result);
      if (Buffer.byteLength(payload) > 2 * 1024 * 1024)
        throw new Error("Result too large");
      return (
        db
          .prepare(
            "UPDATE jobs SET state=?,result=?,finished_at=? WHERE id=? AND state='running'",
          )
          .run(result.status, payload, Date.now(), id).changes === 1
      );
    },
    cancelQueued(id) {
      return (
        db
          .prepare(
            "UPDATE jobs SET state='canceled',finished_at=? WHERE id=? AND state='queued'",
          )
          .run(Date.now(), id).changes === 1
      );
    },
    recoverInterrupted() {
      // Call only after exclusive worker ownership and orphan cleanup.
      return db
        .prepare(
          "UPDATE jobs SET state='failed',finished_at=?,result=? WHERE state='running'",
        )
        .run(
          Date.now(),
          JSON.stringify({ status: "failed", reason: "worker_interrupted" }),
        ).changes;
    },
    get(id) {
      return db.prepare("SELECT * FROM jobs WHERE id=?").get(id) ?? null;
    },
    close() {
      db.close();
    },
  };
}
