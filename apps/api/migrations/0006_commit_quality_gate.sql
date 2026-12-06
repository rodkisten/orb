CREATE TABLE IF NOT EXISTS commit_quality_gate (
  operation_key TEXT PRIMARY KEY,
  digest TEXT NOT NULL,
  commit_sha TEXT NOT NULL,
  jobs_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS commit_quality_gate_sha ON commit_quality_gate(commit_sha);
