export async function operationDigest(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return Array.from(new Uint8Array(bytes), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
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
