import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { createExecutionPlan } from "./index.mjs";

import { recoverInterruptedJobs } from "./recovery-transaction.mjs";

function initializeQueueDatabase(filename) {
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
    CREATE TABLE IF NOT EXISTS job_idempotency (
      key TEXT PRIMARY KEY, job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id)
    );
    CREATE TABLE IF NOT EXISTS runner_admission (id INTEGER PRIMARY KEY CHECK(id=1), draining INTEGER NOT NULL CHECK(draining IN (0,1)));
    INSERT OR IGNORE INTO runner_admission VALUES(1,0);
  `);
  const columns = db.prepare("PRAGMA table_info(jobs)").all();
  const hasColumn = (name) => columns.some((c) => c.name === name);
  // Forward-compatible migration: additive columns only, safe on live databases.
  for (const [name, type] of [
    ["cli_args", "TEXT"],
    ["claimed_at", "INTEGER"],
    ["executor_id", "TEXT"],
    ["stage", "TEXT"],
    ["heartbeat_at", "INTEGER"],
  ]) {
    if (!hasColumn(name))
      db.exec(`ALTER TABLE jobs ADD COLUMN ${name} ${type}`);
  }
  db.exec(
    "CREATE INDEX IF NOT EXISTS jobs_heartbeat ON jobs(state, heartbeat_at)",
  );
  return db;
}

function enqueueJob(db, allowedRepositories, input, canEnqueue) {
  const plan = createExecutionPlan(input, allowedRepositories);
  const key = input.idempotencyKey;
  const cliArgs = input.args === undefined ? null : JSON.stringify(input.args);
  if (
    key !== undefined &&
    (typeof key !== "string" || !/^[a-f0-9]{64}$/.test(key))
  )
    throw new Error("Invalid idempotency key");
  // The lookup and insert share a write transaction, including across
  // separate SQLite connections. Existing jobs remain readable while draining.
  db.exec("BEGIN IMMEDIATE");
  try {
    if (key !== undefined) {
      const existing = db
        .prepare(
          "SELECT j.id,j.repository,j.sha,j.task,j.cli_args FROM job_idempotency k JOIN jobs j ON j.id=k.job_id WHERE k.key=?",
        )
        .get(key);
      if (existing) {
        if (
          existing.repository !== plan.repository ||
          existing.sha !== plan.sha ||
          existing.task !== plan.task ||
          existing.cli_args !== cliArgs
        ) {
          const error = new Error("Idempotency key already used");
          error.code = "IDEMPOTENCY_CONFLICT";
          throw error;
        }
        db.exec("COMMIT");
        return existing.id;
      }
    }
    if (!canEnqueue())
      throw Object.assign(new Error("Runner storage maintenance"), {
        code: "RUNNER_STORAGE_MAINTENANCE",
      });
    const id = randomUUID();
    const inserted = db
      .prepare(
        "INSERT INTO jobs(id,repository,sha,task,state,created_at,cli_args) SELECT ?,?,?,?,'queued',?,? WHERE (SELECT draining FROM runner_admission WHERE id=1)=0",
      )
      .run(id, plan.repository, plan.sha, plan.task, Date.now(), cliArgs);
    if (inserted.changes !== 1) {
      const error = new Error("Runner is draining");
      error.code = "RUNNER_DRAINING";
      throw error;
    }
    if (key !== undefined)
      db.prepare("INSERT INTO job_idempotency(key,job_id) VALUES(?,?)").run(
        key,
        id,
      );
    db.exec("COMMIT");
    return id;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function openQueue(
  filename,
  allowedRepositories,
  { canEnqueue = () => true } = {},
) {
  const db = initializeQueueDatabase(filename);
  return {
    setDraining(value) {
      db.prepare("UPDATE runner_admission SET draining=? WHERE id=1").run(
        value ? 1 : 0,
      );
    },
    admissionStatus() {
      return db
        .prepare(
          "SELECT draining, (SELECT count(*) FROM jobs WHERE state='queued') AS queued, (SELECT count(*) FROM jobs WHERE state='running') AS running FROM runner_admission WHERE id=1",
        )
        .get();
    },

    beginSessionOperation({ repository, sha }) {
      const plan = createExecutionPlan(
        {
          repository,
          sha,
          task: "dev-exec",
          args: ["true"],
        },
        allowedRepositories,
      );

      if (!canEnqueue())
        throw Object.assign(new Error("Runner storage maintenance"), {
          code: "RUNNER_STORAGE_MAINTENANCE",
        });

      const id = randomUUID();

      const now = Date.now();
      const inserted = db
        .prepare(
          "INSERT INTO jobs(id,repository,sha,task,state,created_at,started_at,claimed_at,stage,heartbeat_at) SELECT ?,?,?,'session-operation','running',?,?,?,'session',? WHERE (SELECT draining FROM runner_admission WHERE id=1)=0",
        )
        .run(id, plan.repository, plan.sha, now, now, now, now);

      if (inserted.changes !== 1)
        throw Object.assign(new Error("Runner is draining"), {
          code: "RUNNER_DRAINING",
        });

      return id;
    },

    pendingCommits() {
      return db
        .prepare(
          "SELECT DISTINCT repository,sha FROM jobs WHERE state IN ('queued','running')",
        )
        .all();
    },
    enqueue(input) {
      return enqueueJob(db, allowedRepositories, input, canEnqueue);
    },
    claim(executorId = null) {
      // Single atomic transition; records claim time, executor identity and a
      // heartbeat baseline so stalls can be distinguished from fresh work.
      const now = Date.now();
      return (
        db
          .prepare(
            "UPDATE jobs SET state='running',started_at=?1,claimed_at=?1,executor_id=?2,stage='claimed',heartbeat_at=?1 WHERE id=(SELECT id FROM jobs WHERE state='queued' ORDER BY created_at,id LIMIT 1) AND state='queued' RETURNING *",
          )
          .get(now, executorId) ?? null
      );
    },
    heartbeat(id, { stage, executorId = null } = {}) {
      // Renew the lease for an actively running job. Returns false when the job
      // is no longer running (completed, canceled, or reclaimed elsewhere).
      const now = Date.now();
      const updated =
        stage === undefined
          ? db
              .prepare(
                "UPDATE jobs SET heartbeat_at=? WHERE id=? AND state='running'",
              )
              .run(now, id)
          : db
              .prepare(
                "UPDATE jobs SET heartbeat_at=?,stage=?,executor_id=COALESCE(?,executor_id) WHERE id=? AND state='running'",
              )
              .run(now, stage, executorId, id);
      return updated.changes === 1;
    },
    expireLeases(ttlMs) {
      // Detect running jobs with no heartbeat within ttlMs. Never silently
      // replays mutations: the job is failed with a distinct reason so an
      // operator (or durable Orchestrator) can decide about orphan cleanup.
      if (!Number.isFinite(ttlMs) || ttlMs <= 0)
        throw new Error("Invalid lease ttl");
      const threshold = Date.now() - ttlMs;
      return db
        .prepare(
          "UPDATE jobs SET state='failed',finished_at=?,result=? WHERE state='running' AND (heartbeat_at IS NULL OR heartbeat_at<?) RETURNING id",
        )
        .all(
          Date.now(),
          JSON.stringify({ status: "failed", reason: "lease_expired" }),
          threshold,
        ).length;
    },
    diagnostics({ executorId = null, leaseTtlMs = null } = {}) {
      const now = Date.now();
      const counts = db
        .prepare("SELECT state, count(*) AS n FROM jobs GROUP BY state")
        .all();
      const byState = Object.create(null);
      let total = 0;
      for (const row of counts) {
        byState[row.state] = row.n;
        total += row.n;
      }
      const oldest = db
        .prepare(
          "SELECT id, created_at FROM jobs WHERE state='queued' ORDER BY created_at,id LIMIT 1",
        )
        .get();
      const running = db
        .prepare(
          "SELECT id, repository, sha, task, stage, heartbeat_at, executor_id, started_at FROM jobs WHERE state='running' ORDER BY started_at",
        )
        .all();
      const threshold = leaseTtlMs ? now - leaseTtlMs : null;
      const staleLeases = running
        .filter((j) => threshold !== null && (j.heartbeat_at ?? 0) < threshold)
        .map((j) => ({
          id: j.id,
          stage: j.stage,
          heartbeatAgeMs: j.heartbeat_at ? now - j.heartbeat_at : null,
        }));
      return {
        total,
        byState,
        queued: byState.queued ?? 0,
        running: byState.running ?? 0,
        oldestQueued: oldest
          ? { id: oldest.id, ageMs: Math.max(0, now - oldest.created_at) }
          : null,
        runningDetail: running.map((j) => ({
          id: j.id,
          repository: j.repository,
          task: j.task,
          stage: j.stage,
          executorId: j.executor_id,
          ownedByRequester: executorId !== null && j.executor_id === executorId,
          heartbeatAgeMs: j.heartbeat_at
            ? Math.max(0, now - j.heartbeat_at)
            : null,
          runAgeMs: j.started_at ? Math.max(0, now - j.started_at) : null,
        })),
        staleLeases,
      };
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
      return recoverInterruptedJobs(db);
    },
    get(id) {
      return db.prepare("SELECT * FROM jobs WHERE id=?").get(id) ?? null;
    },
    close() {
      db.close();
    },
  };
}
