import { createHash } from "node:crypto";

export function initializeBatchStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS execution_batches (
      repository TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      digest TEXT NOT NULL,
      response_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(repository, operation_id)
    );
  `);
}

function manifestDigest(input, jobs) {
  const entries = jobs.map(({ name, input: job }) => [
    name,
    job.task,
    job.args ?? null,
  ]);

  entries.sort((a, b) => a[0].localeCompare(b[0]));

  return createHash("sha256")
    .update(JSON.stringify([input.repository, input.sha, entries]))
    .digest("hex");
}

function conflict() {
  return Object.assign(new Error("Idempotency key already used"), {
    code: "IDEMPOTENCY_CONFLICT",
  });
}

export function persistExecutionBatch(db, input, jobs, enqueue) {
  const digest = manifestDigest(input, jobs);

  db.exec("BEGIN IMMEDIATE");

  try {
    const existing = db
      .prepare(
        `
      SELECT digest, response_json
      FROM execution_batches
      WHERE repository=? AND operation_id=?
    `,
      )
      .get(input.repository, input.operationId);

    if (existing) {
      if (existing.digest !== digest) throw conflict();

      const response = JSON.parse(existing.response_json);

      db.exec("COMMIT");

      return response;
    }

    const response = {
      operationId: input.operationId,
      repository: input.repository,
      sha: input.sha,
      jobs: jobs.map(({ name, input: job }) => ({
        name,
        task: job.task,
        id: enqueue(job),
      })),
    };

    db.prepare(
      `
      INSERT INTO execution_batches
      (repository, operation_id, digest, response_json, created_at)
      VALUES (?, ?, ?, ?, ?)
    `,
    ).run(
      input.repository,
      input.operationId,
      digest,
      JSON.stringify(response),
      Date.now(),
    );

    db.exec("COMMIT");

    return response;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
