export { operationDigest } from "../../../../core/github/operation-digest";
export type CommitOperation = {
  digest: string;
  state: string;
  commit_sha: string | null;
};
export class CommitJournal {
  constructor(private db: D1Database) {}
  async claim(key: string, digest: string) {
    const result = await this.db
      .prepare(
        "INSERT INTO commit_operations(operation_key,digest,state,updated_at) VALUES(?,?,'pending',?) ON CONFLICT(operation_key) DO NOTHING",
      )
      .bind(key, digest, Date.now())
      .run();
    const row = await this.db
      .prepare(
        "SELECT digest,state,commit_sha FROM commit_operations WHERE operation_key=?",
      )
      .bind(key)
      .first<CommitOperation>();
    if (!row) throw new Error("Journal unavailable");
    return { acquired: result.meta.changes === 1, row };
  }
  // Only a Flow gate may reclaim an old claim without a candidate.
  // Gate preparation never mutates refs; a competing recorder still has to
  // win the existing commit_sha CAS in record().
  async reclaimPreparation(
    key: string,
    digest: string,
    priorUpdatedAt: number,
    now = Date.now(),
  ) {
    if (now - priorUpdatedAt < 60000) return false;
    const result = await this.db
      .prepare(
        "UPDATE commit_operations SET updated_at=? WHERE operation_key=? AND digest=? AND state='pending' AND commit_sha IS NULL AND updated_at=?",
      )
      .bind(now, key, digest, priorUpdatedAt)
      .run();
    return result.meta.changes === 1;
  }
  async reprepare(
    key: string,
    digest: string,
    priorSha: string,
    nextSha: string,
  ) {
    const result = await this.db
      .prepare(
        "UPDATE commit_operations SET commit_sha=?,state='prepared',updated_at=?,reprepare_count=reprepare_count+1 WHERE operation_key=? AND digest=? AND state='prepared' AND commit_sha=? AND reprepare_count<3",
      )
      .bind(nextSha, Date.now(), key, digest, priorSha)
      .run();
    if (result.meta.changes !== 1)
      throw new Error("ORB_QUALITY_GATE_REPREPARE_LIMIT_OR_CONFLICT");
  }
  async record(
    key: string,
    digest: string,
    sha: string,
    state: "prepared" | "published",
  ) {
    const result = await this.db
      .prepare(
        "UPDATE commit_operations SET commit_sha=?,state=?,updated_at=? WHERE operation_key=? AND digest=? AND state IN ('pending','prepared','published') AND (commit_sha IS NULL OR commit_sha=?)",
      )
      .bind(sha, state, Date.now(), key, digest, sha)
      .run();
    if (result.meta.changes !== 1) throw new Error("Journal update failed");
  }
}
