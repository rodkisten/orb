import { createHash } from "node:crypto";

const identityPattern = /^[a-zA-Z0-9_.:-]{1,128}$/;
const repositoryPattern = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const shaPattern = /^[a-f0-9]{40}$/;

function validateObject(value, keys) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  ) {
    throw new Error("Invalid session input");
  }
}

function validateIdentity(repository, sessionId) {
  if (
    typeof repository !== "string" ||
    !repositoryPattern.test(repository) ||
    typeof sessionId !== "string" ||
    !identityPattern.test(sessionId)
  ) {
    throw new Error("Invalid session identity");
  }
}

function conflict(message) {
  return Object.assign(new Error(message), { code: "IDEMPOTENCY_CONFLICT" });
}

function transaction(db, execute) {
  db.exec("BEGIN IMMEDIATE");

  try {
    const result = execute();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function digest(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function initializeSessionStore(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS execution_sessions (
      repository TEXT NOT NULL,
      session_id TEXT NOT NULL,
      sha TEXT NOT NULL,
      state TEXT NOT NULL
        CHECK(state IN ('open','closing','closed')),
      revision INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY(repository, session_id)
    );

    CREATE TABLE IF NOT EXISTS execution_session_jobs (
      repository TEXT NOT NULL,
      session_id TEXT NOT NULL,
      execution_id TEXT NOT NULL,
      job_id TEXT NOT NULL UNIQUE REFERENCES jobs(id),
      digest TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY(repository, session_id, execution_id),
      FOREIGN KEY(repository, session_id)
        REFERENCES execution_sessions(repository, session_id)
    );

    CREATE INDEX IF NOT EXISTS execution_sessions_state
      ON execution_sessions(repository, state);

    CREATE INDEX IF NOT EXISTS execution_session_jobs_session
      ON execution_session_jobs(repository, session_id);
  `);
}

function requireSession(db, repository, sessionId) {
  validateIdentity(repository, sessionId);

  const row = db
    .prepare(
      `
    SELECT *
    FROM execution_sessions
    WHERE repository=? AND session_id=?
  `,
    )
    .get(repository, sessionId);

  if (!row) {
    throw new Error("Session not found");
  }

  return row;
}

function settleSession(db, repository, sessionId) {
  db.prepare(
    `
    UPDATE execution_sessions
    SET state='closed',
        revision=revision+1,
        updated_at=?
    WHERE repository=?
      AND session_id=?
      AND state='closing'
      AND NOT EXISTS (
        SELECT 1
        FROM execution_session_jobs s
        JOIN jobs j ON j.id=s.job_id
        WHERE s.repository=execution_sessions.repository
          AND s.session_id=execution_sessions.session_id
          AND j.state IN ('queued','running')
      )
  `,
  ).run(Date.now(), repository, sessionId);
}

function sessionSnapshot(db, repository, sessionId) {
  settleSession(db, repository, sessionId);

  const row = requireSession(db, repository, sessionId);

  const jobs = db
    .prepare(
      `
    SELECT
      s.execution_id AS executionId,
      j.id,
      j.task,
      j.state,
      j.created_at AS createdAt,
      j.started_at AS startedAt,
      j.finished_at AS finishedAt
    FROM execution_session_jobs s
    JOIN jobs j ON j.id=s.job_id
    WHERE s.repository=? AND s.session_id=?
    ORDER BY s.created_at, s.execution_id
  `,
    )
    .all(repository, sessionId);

  return {
    repository: row.repository,
    sessionId: row.session_id,
    sha: row.sha,
    state: row.state,
    revision: row.revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    jobs,
    activeJobs: jobs.filter((job) => ["queued", "running"].includes(job.state))
      .length,
  };
}

export function openExecutionSession(db, input, allowedRepositories) {
  validateObject(input, ["repository", "sessionId", "sha"]);

  validateIdentity(input.repository, input.sessionId);

  if (!allowedRepositories.includes(input.repository)) {
    throw new Error("Repository outside configured owner scope or invalid");
  }

  if (typeof input.sha !== "string" || !shaPattern.test(input.sha)) {
    throw new Error("Immutable commit SHA required");
  }

  return transaction(db, () => {
    const now = Date.now();

    db.prepare(
      `
      INSERT INTO execution_sessions (
        repository,
        session_id,
        sha,
        state,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, 'open', ?, ?)
      ON CONFLICT(repository, session_id) DO NOTHING
    `,
    ).run(input.repository, input.sessionId, input.sha, now, now);

    const row = requireSession(db, input.repository, input.sessionId);

    if (row.sha !== input.sha) {
      throw conflict("Session identity already used");
    }

    return sessionSnapshot(db, input.repository, input.sessionId);
  });
}

function validateExecutionInput(input) {
  validateObject(input, [
    "repository",
    "sessionId",
    "executionId",
    "task",
    "args",
  ]);

  validateIdentity(input.repository, input.sessionId);

  if (
    typeof input.executionId !== "string" ||
    !identityPattern.test(input.executionId) ||
    typeof input.task !== "string" ||
    !identityPattern.test(input.task) ||
    (input.args !== undefined &&
      (!Array.isArray(input.args) ||
        input.args.length > 64 ||
        input.args.some(
          (arg) =>
            typeof arg !== "string" || arg.length > 4096 || arg.includes("\0"),
        )))
  ) {
    throw new Error("Invalid session execution");
  }
}

export function executeInSession(db, input, enqueue) {
  validateExecutionInput(input);

  return transaction(db, () => {
    const row = requireSession(db, input.repository, input.sessionId);

    const executionDigest = digest([row.sha, input.task, input.args ?? null]);

    const existing = db
      .prepare(
        `
      SELECT job_id, digest
      FROM execution_session_jobs
      WHERE repository=?
        AND session_id=?
        AND execution_id=?
    `,
      )
      .get(row.repository, row.session_id, input.executionId);

    if (existing) {
      if (existing.digest !== executionDigest) {
        throw conflict("Session execution identity already used");
      }

      return {
        repository: row.repository,
        sessionId: row.session_id,
        executionId: input.executionId,
        jobId: existing.job_id,
        replayed: true,
      };
    }

    if (row.state !== "open") {
      throw new Error("Session is not open");
    }

    const count = db
      .prepare(
        `
      SELECT count(*) AS total
      FROM execution_session_jobs
      WHERE repository=? AND session_id=?
    `,
      )
      .get(row.repository, row.session_id).total;

    if (count >= 256) {
      throw new Error("Session execution limit reached");
    }

    const jobId = enqueue({
      repository: row.repository,
      sha: row.sha,
      task: input.task,
      ...(input.args === undefined ? {} : { args: [...input.args] }),
      idempotencyKey: digest([
        "orb-runner-session-v1",
        row.repository.toLowerCase(),
        row.session_id,
        input.executionId,
      ]),
    });

    db.prepare(
      `
      INSERT INTO execution_session_jobs (
        repository,
        session_id,
        execution_id,
        job_id,
        digest,
        created_at
      )
      VALUES (?, ?, ?, ?, ?, ?)
    `,
    ).run(
      row.repository,
      row.session_id,
      input.executionId,
      jobId,
      executionDigest,
      Date.now(),
    );

    db.prepare(
      `
      UPDATE execution_sessions
      SET revision=revision+1,
          updated_at=?
      WHERE repository=? AND session_id=?
    `,
    ).run(Date.now(), row.repository, row.session_id);

    return {
      repository: row.repository,
      sessionId: row.session_id,
      executionId: input.executionId,
      jobId,
      replayed: false,
    };
  });
}

export function getExecutionSession(db, repository, sessionId) {
  return transaction(db, () => sessionSnapshot(db, repository, sessionId));
}

export function closeExecutionSession(db, input) {
  validateObject(input, ["repository", "sessionId"]);

  return transaction(db, () => {
    const row = requireSession(db, input.repository, input.sessionId);

    if (row.state === "open") {
      db.prepare(
        `
        UPDATE execution_sessions
        SET state='closing',
            revision=revision+1,
            updated_at=?
        WHERE repository=?
          AND session_id=?
          AND state='open'
      `,
      ).run(Date.now(), row.repository, row.session_id);
    }

    return sessionSnapshot(db, row.repository, row.session_id);
  });
}
