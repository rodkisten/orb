// Store only hashes of bearer credentials; redemption is atomic.
export const PREVIEW_PASS_TTL = 3600;

function credential(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function validCredential(value: string): boolean {
  return /^[a-f0-9]{64}$/.test(value);
}

export async function issuePreviewPass(db: D1Database, hostname: string) {
  // Initial pilot is deliberately restricted to the existing sandbox gateway.
  if (!/^sandbox-pr[1-9][0-9]{0,8}\.migos\.club$/.test(hostname)) {
    throw new Error("Unsupported preview hostname");
  }
  const token = credential();
  const expiresAt = Math.floor(Date.now() / 1000) + PREVIEW_PASS_TTL;
  await db.prepare("INSERT INTO preview_passes (token_hash, hostname, expires_at) VALUES (?, ?, ?)")
    .bind(await digest(token), hostname, expiresAt).run();
  return { token, expiresAt };
}

export async function redeemPreviewPass(db: D1Database, hostname: string, token: string) {
  if (!validCredential(token)) return null;
  const session = credential();
  const now = Math.floor(Date.now() / 1000);
  const row = await db.prepare(
    "UPDATE preview_passes SET redeemed_at = ?, session_hash = ? WHERE token_hash = ? AND hostname = ? AND expires_at > ? AND redeemed_at IS NULL RETURNING expires_at",
  ).bind(now, await digest(session), await digest(token), hostname, now)
    .first<{ expires_at: number }>();
  return row ? { session, expiresAt: row.expires_at } : null;
}

export async function verifyPreviewSession(db: D1Database, hostname: string, session: string): Promise<boolean> {
  if (!validCredential(session)) return false;
  const row = await db.prepare(
    "SELECT 1 AS valid FROM preview_passes WHERE session_hash = ? AND hostname = ? AND expires_at > ? AND redeemed_at IS NOT NULL",
  ).bind(await digest(session), hostname, Math.floor(Date.now() / 1000)).first();
  return row !== null;
}
