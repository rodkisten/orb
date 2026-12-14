import { initializeBatchStore, persistExecutionBatch } from "./batch-store.mjs";
import {
  initializeSessionStore,
  openExecutionSession,
  executeInSession,
  getExecutionSession,
  closeExecutionSession,
} from "./execution-session.mjs";
import {
  initializePipelineStore,
  enqueuePipeline,
  readPipeline,
  claimReadyJob,
  cancelBlockedPipelineJobs,
} from "./pipeline-store.mjs";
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
  if (
    !db
      .prepare("PRAGMA table_info(jobs)")
      .all()
      .some((c) => c.name === "cli_args")
  )
    db.exec("ALTER TABLE jobs ADD COLUMN cli_args TEXT");
  initializePipelineStore(db);
  initializeSessionStore(db);
  initializeBatchStore(db);
  return db;
}

function findExistingJob(db, key, plan, cliArgs) {
  if (key === undefined) return null;

  const existing = db
    .prepare(
      "SELECT j.id,j.repository,j.sha,j.task,j.cli_args FROM job_idempotency k JOIN jobs j ON j.id=k.job_id WHERE k.key=?",
    )
    .get(key);

  if (!existing) return null;

  if (
    existing.repository !== plan.repository ||
    existing.sha !== plan.sha ||
    existing.task !== plan.task ||
    existing.cli_args !== cliArgs
  ) {
    throw Object.assign(new Error("Idempotency key already used"), {
      code: "IDEMPOTENCY_CONFLICT",
    });
  }

  return existing.id;
}

function enqueueJob(
  db,
  allowedRepositories,
  input,
  canEnqueue,
  ownsTransaction = true,
) {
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
  if (ownsTransaction) db.exec("BEGIN IMMEDIATE");
  try {
    const existingId = findExistingJob(db, key, plan, cliArgs);

    if (existingId !== null) {
      if (ownsTransaction) db.exec("COMMIT");
      return existingId;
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
    if (ownsTransaction) db.exec("COMMIT");
    return id;
  } catch (error) {
    if (ownsTransaction) db.exec("ROLLBACK");
    throw error;
  }
}

function enqueueBatchJobs(db, allowedRepositories, inputs, canEnqueue) {
  if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > 32) {
    throw new Error("Invalid batch size");
  }

  const keys = new Set();

  for (const input of inputs) {
    createExecutionPlan(input, allowedRepositories);

    const key = input.idempotencyKey;

    if (
      typeof key !== "string" ||
      !/^[a-f0-9]{64}$/.test(key) ||
      keys.has(key)
    ) {
      throw new Error("Invalid batch idempotency key");
    }

    keys.add(key);
  }

  db.exec("BEGIN IMMEDIATE");

  try {
    const ids = inputs.map((input) =>
      enqueueJob(db, allowedRepositories, input, canEnqueue, false),
    );

    db.exec("COMMIT");

    return ids;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function createBatchSubmitter(db, allowedRepositories, canEnqueue) {
  return (input, jobs) =>
    persistExecutionBatch(db, input, jobs, (job) =>
      enqueueJob(db, allowedRepositories, job, canEnqueue, false),
    );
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

    enqueueBatch(inputs) {
      return enqueueBatchJobs(db, allowedRepositories, inputs, canEnqueue);
    },
    submitBatch: createBatchSubmitter(db, allowedRepositories, canEnqueue),
    openSession(input) {
      return openExecutionSession(db, input, allowedRepositories);
    },
    executeSession(input) {
      return executeInSession(db, input, (job) =>
        enqueueJob(db, allowedRepositories, job, canEnqueue, false),
      );
    },
    getSession(repository, sessionId) {
      return getExecutionSession(db, repository, sessionId);
    },
    closeSession(input) {
      return closeExecutionSession(db, input);
    },
    enqueuePipeline(input) {
      return enqueuePipeline(db, input, (job) =>
        enqueueJob(db, allowedRepositories, job, canEnqueue, false),
      );
    },
    getPipeline(repository, operationId) {
      cancelBlockedPipelineJobs(db);
      return readPipeline(db, repository, operationId);
    },
    claim() {
      return claimReadyJob(db);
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
