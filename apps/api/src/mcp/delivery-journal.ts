import { assertDeliveryTransition, type DeliveryState } from "./delivery-state";

export interface DeliveryRecord {
  id: string;
  repository: string;
  digest: string;
  state: DeliveryState;
  revision: number;
  commit_sha: string | null;
  created_at: number;
  updated_at: number;
}

export class DeliveryJournal {
  constructor(private readonly db: D1Database) {}

  async get(id: string, repository: string) {
    return this.db
      .prepare("SELECT * FROM delivery_operations WHERE id=? AND repository=?")
      .bind(id, repository.toLowerCase())
      .first<DeliveryRecord>();
  }

  async claim(id: string, repository: string, digest: string) {
    const now = Date.now();
    repository = repository.toLowerCase();

    const result = await this.db
      .prepare(
        `INSERT INTO delivery_operations
       (id,repository,digest,state,revision,created_at,updated_at)
       VALUES(?,?,?,'queued',0,?,?)
       ON CONFLICT(repository,id) DO NOTHING`,
      )
      .bind(id, repository, digest, now, now)
      .run();

    const row = await this.get(id, repository);

    if (!row) throw new Error("DELIVERY_JOURNAL_UNAVAILABLE");
    if (row.digest !== digest) {
      throw new Error("DELIVERY_OPERATION_CONFLICT");
    }

    return { acquired: result.meta.changes === 1, row };
  }

  async transition(
    current: DeliveryRecord,
    next: DeliveryState,
    commitSha?: string,
  ) {
    assertDeliveryTransition(current.state, next);

    if (commitSha && !/^[a-f0-9]{40}$/.test(commitSha)) {
      throw new Error("DELIVERY_INVALID_SHA");
    }

    if (current.commit_sha && commitSha && current.commit_sha !== commitSha) {
      throw new Error("DELIVERY_SHA_CONFLICT");
    }

    const sha = current.commit_sha ?? commitSha ?? null;

    if (
      !["queued", "publishing", "failed", "canceled"].includes(next) &&
      !sha
    ) {
      throw new Error("DELIVERY_SHA_REQUIRED");
    }

    const result = await this.db
      .prepare(
        `UPDATE delivery_operations
       SET state=?,commit_sha=?,revision=revision+1,updated_at=?
       WHERE id=? AND repository=? AND digest=?
         AND state=? AND revision=?`,
      )
      .bind(
        next,
        sha,
        Date.now(),
        current.id,
        current.repository,
        current.digest,
        current.state,
        current.revision,
      )
      .run();

    if (result.meta.changes !== 1) {
      throw new Error("DELIVERY_CONCURRENT_UPDATE");
    }

    return this.get(current.id, current.repository);
  }
}
