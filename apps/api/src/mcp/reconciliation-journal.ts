export type ReconciliationState =
  | "pending"
  | "candidate_ready"
  | "formatted"
  | "linted"
  | "validated"
  | "conflict"
  | "already_applied"
  | "failed";

export type ReconciliationAttempt = {
  operation_key: string;
  parent_key: string;
  source_id: string;
  source_fingerprint: string;
  remote_sha: string;
  candidate_id: string | null;
  candidate_fingerprint: string | null;
  state: ReconciliationState;
  updated_at: number;
};

const transitions: Partial<Record<ReconciliationState, ReconciliationState[]>> =
  {
    pending: ["candidate_ready", "conflict", "already_applied", "failed"],
    candidate_ready: ["formatted", "failed"],
    formatted: ["linted", "failed"],
    linted: ["validated", "failed"],
  };

export class ReconciliationJournal {
  constructor(private db: D1Database) {}

  async read(key: string) {
    return this.db
      .prepare(
        "SELECT * FROM worktree_reconciliation_attempts WHERE operation_key=?",
      )
      .bind(key)
      .first<ReconciliationAttempt>();
  }

  async claim(
    input: Pick<
      ReconciliationAttempt,
      | "operation_key"
      | "parent_key"
      | "source_id"
      | "source_fingerprint"
      | "remote_sha"
    >,
  ) {
    await this.db
      .prepare(
        "INSERT INTO worktree_reconciliation_attempts(operation_key,parent_key,source_id,source_fingerprint,remote_sha,state,updated_at) VALUES(?,?,?,?,?,'pending',?) ON CONFLICT(operation_key) DO NOTHING",
      )
      .bind(
        input.operation_key,
        input.parent_key,
        input.source_id,
        input.source_fingerprint,
        input.remote_sha,
        Date.now(),
      )
      .run();
    const row = await this.read(input.operation_key);
    if (
      !row ||
      row.parent_key !== input.parent_key ||
      row.source_id !== input.source_id ||
      row.source_fingerprint !== input.source_fingerprint ||
      row.remote_sha !== input.remote_sha
    )
      throw new Error("RECONCILIATION_IDENTITY_CONFLICT");
    return row;
  }

  async advance(
    row: ReconciliationAttempt,
    next: ReconciliationState,
    candidate?: { id: string; fingerprint: string },
  ) {
    if (!transitions[row.state]?.includes(next))
      throw new Error("RECONCILIATION_INVALID_TRANSITION");
    if ((next === "candidate_ready") !== Boolean(candidate))
      throw new Error("RECONCILIATION_INVALID_CANDIDATE");
    if (
      candidate &&
      (!/^[a-f0-9-]{36}$/.test(candidate.id) ||
        !/^[a-f0-9]{64}$/.test(candidate.fingerprint))
    )
      throw new Error("RECONCILIATION_INVALID_CANDIDATE");
    const result = await this.db
      .prepare(
        "UPDATE worktree_reconciliation_attempts SET state=?,candidate_id=?,candidate_fingerprint=?,updated_at=? WHERE operation_key=? AND state=? AND updated_at=?",
      )
      .bind(
        next,
        candidate?.id ?? row.candidate_id,
        candidate?.fingerprint ?? row.candidate_fingerprint,
        Date.now(),
        row.operation_key,
        row.state,
        row.updated_at,
      )
      .run();
    if (result.meta.changes !== 1)
      throw new Error("RECONCILIATION_STATE_CONFLICT");
    return this.read(row.operation_key);
  }
}
