import { createPipelinePlan, summarizePipeline } from './execution-pipeline.mjs';

export function initializePipelineStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS execution_pipelines (
      repository TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      sha TEXT NOT NULL,
      digest TEXT NOT NULL,
      fail_fast INTEGER NOT NULL CHECK(fail_fast IN (0,1)),
      created_at INTEGER NOT NULL,
      PRIMARY KEY(repository, operation_id)
    );

    CREATE TABLE IF NOT EXISTS execution_pipeline_jobs (
      repository TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      name TEXT NOT NULL,
      job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id),
      PRIMARY KEY(repository, operation_id, name),
      FOREIGN KEY(repository, operation_id)
        REFERENCES execution_pipelines(repository, operation_id)
    );

    CREATE TABLE IF NOT EXISTS execution_pipeline_dependencies (
      job_id TEXT NOT NULL REFERENCES jobs(id),
      dependency_id TEXT NOT NULL REFERENCES jobs(id),
      PRIMARY KEY(job_id, dependency_id),
      CHECK(job_id <> dependency_id)
    );

    CREATE INDEX IF NOT EXISTS execution_pipeline_dependencies_parent
      ON execution_pipeline_dependencies(dependency_id);
  `);
}

export function readPipeline(db, repository, operationId) {
  const pipeline = db
    .prepare(`
    SELECT *
    FROM execution_pipelines
    WHERE repository=? AND operation_id=?
  `)
    .get(repository, operationId);

  if (!pipeline) return null;

  const jobs = db
    .prepare(`
    SELECT
      p.name,
      j.id,
      j.task,
      j.state,
      j.created_at,
      j.started_at,
      j.finished_at
    FROM execution_pipeline_jobs p
    JOIN jobs j ON j.id=p.job_id
    WHERE p.repository=? AND p.operation_id=?
    ORDER BY p.name
  `)
    .all(repository, operationId);

  const dependencies = db.prepare(`
    SELECT parent.name
    FROM execution_pipeline_dependencies d
    JOIN execution_pipeline_jobs parent
      ON parent.job_id=d.dependency_id
    WHERE d.job_id=?
    ORDER BY parent.name
  `);

  return summarizePipeline(
    pipeline,
    jobs.map((job) => ({
      ...job,
      dependsOn: dependencies.all(job.id).map((parent) => parent.name),
    })),
  );
}

export function enqueuePipeline(db, input, enqueue) {
  const plan = createPipelinePlan(input);

  db.exec('BEGIN IMMEDIATE');

  try {
    const existing = db
      .prepare(`
      SELECT digest
      FROM execution_pipelines
      WHERE repository=? AND operation_id=?
    `)
      .get(plan.repository, plan.operationId);

    if (existing) {
      if (existing.digest !== plan.digest) {
        throw Object.assign(new Error('Pipeline identity already used'), {
          code: 'IDEMPOTENCY_CONFLICT',
        });
      }
    } else {
      db.prepare(`
        INSERT INTO execution_pipelines
          (repository, operation_id, sha, digest, fail_fast, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        plan.repository,
        plan.operationId,
        plan.sha,
        plan.digest,
        Number(plan.failFast),
        Date.now(),
      );

      const ids = new Map();

      const insertJob = db.prepare(`
        INSERT INTO execution_pipeline_jobs
          (repository, operation_id, name, job_id)
        VALUES (?, ?, ?, ?)
      `);

      const insertDependency = db.prepare(`
        INSERT INTO execution_pipeline_dependencies
          (job_id, dependency_id)
        VALUES (?, ?)
      `);

      for (const job of plan.jobs) {
        const id = enqueue(job.input);

        ids.set(job.name, id);

        insertJob.run(plan.repository, plan.operationId, job.name, id);
      }

      for (const job of plan.jobs) {
        for (const parent of job.dependsOn) {
          insertDependency.run(ids.get(job.name), ids.get(parent));
        }
      }
    }

    const result = readPipeline(db, plan.repository, plan.operationId);

    db.exec('COMMIT');

    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function cancelBlockedPipelineJobs(db) {
  const result = JSON.stringify({
    status: 'canceled',
    reason: 'pipeline_dependency_failed',
    executed: false,
  });

  // Repeat until transitive descendants are settled.
  // A pipeline contains at most 32 jobs.
  const statement = db.prepare(`
    UPDATE jobs
    SET state='canceled',
        finished_at=?,
        result=?
    WHERE state='queued'
      AND (
        EXISTS (
          SELECT 1
          FROM execution_pipeline_dependencies d
          JOIN jobs parent ON parent.id=d.dependency_id
          WHERE d.job_id=jobs.id
            AND parent.state IN ('failed','timed_out','canceled')
        )
        OR EXISTS (
          SELECT 1
          FROM execution_pipeline_jobs member
          JOIN execution_pipelines p
            ON p.repository=member.repository
            AND p.operation_id=member.operation_id
          JOIN execution_pipeline_jobs sibling
            ON sibling.repository=p.repository
            AND sibling.operation_id=p.operation_id
          JOIN jobs failed ON failed.id=sibling.job_id
          WHERE member.job_id=jobs.id
            AND p.fail_fast=1
            AND failed.state IN ('failed','timed_out','canceled')
        )
      )
  `);

  let canceled = 0;

  for (let i = 0; i < 32; i++) {
    const changes = Number(statement.run(Date.now(), result).changes);

    canceled += changes;

    if (!changes) break;
  }

  return canceled;
}

export function claimReadyJob(db) {
  db.exec('BEGIN IMMEDIATE');

  try {
    cancelBlockedPipelineJobs(db);

    const job =
      db
        .prepare(`
      UPDATE jobs
      SET state='running', started_at=?
      WHERE id=(
        SELECT candidate.id
        FROM jobs candidate
        WHERE candidate.state='queued'
          AND NOT EXISTS (
            SELECT 1
            FROM execution_pipeline_dependencies d
            LEFT JOIN jobs parent ON parent.id=d.dependency_id
            WHERE d.job_id=candidate.id
              AND (
                parent.id IS NULL
                OR parent.state<>'succeeded'
              )
          )
        ORDER BY candidate.created_at, candidate.id
        LIMIT 1
      )
      AND state='queued'
      RETURNING *
    `)
        .get(Date.now()) ?? null;

    db.exec('COMMIT');

    return job;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
