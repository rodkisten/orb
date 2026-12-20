CREATE TABLE IF NOT EXISTS flow_runs (
  repository TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  digest TEXT NOT NULL,
  run_id TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (repository, operation_id)
);
CREATE INDEX IF NOT EXISTS flow_runs_repository_created
ON flow_runs(repository, created_at DESC);
