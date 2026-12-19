CREATE TABLE IF NOT EXISTS worktree_reconciliation_attempts (
  operation_key TEXT PRIMARY KEY,
  parent_key TEXT NOT NULL,
  source_id TEXT NOT NULL,
  source_fingerprint TEXT NOT NULL,
  remote_sha TEXT NOT NULL,
  candidate_id TEXT,
  candidate_fingerprint TEXT,
  state TEXT NOT NULL CHECK (state IN (
    'pending', 'candidate_ready', 'formatted', 'linted',
    'validated', 'conflict', 'already_applied', 'failed'
  )),
  updated_at INTEGER NOT NULL,
  UNIQUE(parent_key, source_id, source_fingerprint, remote_sha)
);

CREATE INDEX IF NOT EXISTS worktree_reconciliation_parent_idx
  ON worktree_reconciliation_attempts(parent_key, updated_at);
