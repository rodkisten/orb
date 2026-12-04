CREATE TABLE IF NOT EXISTS preview_passes (
  token_hash TEXT PRIMARY KEY,
  hostname TEXT NOT NULL,
  deployment_sha TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  redeemed_at INTEGER,
  session_hash TEXT UNIQUE,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS preview_passes_expiry ON preview_passes(expires_at);
