import { ciTargetSchema, type CiTarget, type observeCi } from "./delivery-ci";

type Observation = Awaited<ReturnType<typeof observeCi>>;

export interface CiRecord {
  repository: string;
  operation_id: string;
  commit_sha: string;
  branch: string;
  workflow: string;
  workflow_id: number | null;
  run_id: number | null;
  run_attempt: number | null;
  state: Observation["state"];
  evidence_json: string | null;
  revision: number;
  updated_at: number;
}

export class DeliveryCiJournal {
  constructor(private readonly db: D1Database) {}

  async get(repository: string, operationId: string) {
    return this.db
      .prepare(
        `SELECT * FROM delivery_ci
         WHERE repository=? AND operation_id=?`,
      )
      .bind(repository.toLowerCase(), operationId)
      .first<CiRecord>();
  }

  async bind(operationId: string, input: CiTarget) {
    const target = ciTargetSchema.parse(input);
    const repository = target.repository.toLowerCase();

    await this.db
      .prepare(
        `INSERT INTO delivery_ci (
           repository, operation_id, commit_sha,
           branch, workflow, updated_at
         )
         SELECT repository, id, commit_sha, ?, ?, ?
         FROM delivery_operations
         WHERE repository=? AND id=? AND commit_sha=?
           AND state IN (
             'published', 'ci_pending', 'ci_running'
           )
         ON CONFLICT(repository, operation_id) DO NOTHING`,
      )
      .bind(
        target.branch,
        target.workflow,
        Date.now(),
        repository,
        operationId,
        target.sha,
      )
      .run();

    const row = await this.get(repository, operationId);

    if (!row) {
      throw new Error("DELIVERY_CI_PUBLICATION_REQUIRED");
    }

    if (
      row.commit_sha !== target.sha ||
      row.branch !== target.branch ||
      row.workflow !== target.workflow
    ) {
      throw new Error("DELIVERY_CI_TARGET_CONFLICT");
    }

    return row;
  }

  async record(current: CiRecord, observation: Observation) {
    const evidence =
      "evidence" in observation ? observation.evidence : undefined;

    if (observation.state === "unconfirmed") {
      return current;
    }

    if (["succeeded", "failed"].includes(observation.state) && !evidence) {
      throw new Error("DELIVERY_CI_EVIDENCE_REQUIRED");
    }

    if (evidence) {
      if (
        evidence.sha !== current.commit_sha ||
        !Number.isSafeInteger(evidence.workflowId) ||
        evidence.workflowId <= 0 ||
        !Number.isSafeInteger(evidence.runId) ||
        evidence.runId <= 0 ||
        !Number.isSafeInteger(evidence.attempt) ||
        evidence.attempt <= 0
      ) {
        throw new Error("DELIVERY_CI_EVIDENCE_MISMATCH");
      }

      if (
        current.workflow_id !== null &&
        current.workflow_id !== evidence.workflowId
      ) {
        throw new Error("DELIVERY_CI_WORKFLOW_CONFLICT");
      }

      if (
        current.run_id !== null &&
        (evidence.runId < current.run_id ||
          (evidence.runId === current.run_id &&
            evidence.attempt < (current.run_attempt ?? 0)))
      ) {
        throw new Error("DELIVERY_CI_STALE_EVIDENCE");
      }

      if (
        observation.state === "succeeded" &&
        (evidence.status !== "completed" || evidence.conclusion !== "success")
      ) {
        throw new Error("DELIVERY_CI_EVIDENCE_MISMATCH");
      }

      if (
        observation.state === "failed" &&
        (evidence.status !== "completed" ||
          ![
            "failure",
            "cancelled",
            "timed_out",
            "action_required",
            "startup_failure",
            "stale",
          ].includes(evidence.conclusion ?? ""))
      ) {
        throw new Error("DELIVERY_CI_EVIDENCE_MISMATCH");
      }
    }

    // Missing inventory must not erase previously verified evidence.
    if (!evidence && current.run_id !== null) {
      return current;
    }

    // A completed attempt cannot regress to an active state.
    if (
      ["succeeded", "failed"].includes(current.state) &&
      evidence?.runId === current.run_id &&
      evidence?.attempt === current.run_attempt
    ) {
      if (observation.state !== current.state) {
        throw new Error("DELIVERY_CI_STALE_EVIDENCE");
      }

      return current;
    }

    const result = await this.db
      .prepare(
        `UPDATE delivery_ci
         SET state=?, workflow_id=?, run_id=?,
             run_attempt=?, evidence_json=?,
             revision=revision+1, updated_at=?
         WHERE repository=? AND operation_id=?
           AND commit_sha=? AND revision=?`,
      )
      .bind(
        observation.state,
        evidence?.workflowId ?? current.workflow_id,
        evidence?.runId ?? current.run_id,
        evidence?.attempt ?? current.run_attempt,
        evidence ? JSON.stringify(evidence) : current.evidence_json,
        Date.now(),
        current.repository,
        current.operation_id,
        current.commit_sha,
        current.revision,
      )
      .run();

    if (result.meta.changes !== 1) {
      throw new Error("DELIVERY_CI_CONCURRENT_UPDATE");
    }

    const row = await this.get(current.repository, current.operation_id);

    if (!row) {
      throw new Error("DELIVERY_JOURNAL_UNAVAILABLE");
    }

    return row;
  }
}
