export const PREVIEW_PASS_TTL_MS = 60 * 60 * 1000;

function randomToken(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function digest(token: string): Promise<string> {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token),
  );
  return Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

export async function issuePreviewPass(
  db: D1Database,
  hostname: string,
  sha: string,
) {
  const token = randomToken();
  const expiresAt = Date.now() + PREVIEW_PASS_TTL_MS;
  await db
    .prepare(
      "INSERT INTO preview_passes (token_hash, hostname, deployment_sha, expires_at) VALUES (?, ?, ?, ?)",
    )
    .bind(await digest(token), hostname, sha, expiresAt)
    .run();
  return { token, expiresAt };
}

export async function redeemPreviewPass(
  db: D1Database,
  token: string,
  hostname: string,
  sha: string,
) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const session = randomToken();
  const now = Date.now();
  const row = await db
    .prepare(
      "UPDATE preview_passes SET redeemed_at = ?, session_hash = ? WHERE token_hash = ? AND hostname = ? AND deployment_sha = ? AND expires_at > ? AND redeemed_at IS NULL AND revoked_at IS NULL RETURNING expires_at",
    )
    .bind(now, await digest(session), await digest(token), hostname, sha, now)
    .first<{ expires_at: number }>();
  return row ? { session, expiresAt: row.expires_at } : null;
}

export async function validatePreviewSession(
  db: D1Database,
  session: string,
  hostname: string,
  sha: string,
): Promise<boolean> {
  if (!/^[a-f0-9]{64}$/.test(session)) return false;
  const row = await db
    .prepare(
      "SELECT 1 AS valid FROM preview_passes WHERE session_hash = ? AND hostname = ? AND deployment_sha = ? AND expires_at > ? AND revoked_at IS NULL AND redeemed_at IS NOT NULL",
    )
    .bind(await digest(session), hostname, sha, Date.now())
    .first();
  return row !== null;
}
