CREATE TABLE IF NOT EXISTS delivery_ci (
  repository TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  commit_sha TEXT NOT NULL
    CHECK (
      length(commit_sha) = 40
      AND commit_sha NOT GLOB '*[^a-f0-9]*'
    ),
  branch TEXT NOT NULL,
  workflow TEXT NOT NULL,
  workflow_id INTEGER,
  run_id INTEGER,
  run_attempt INTEGER,
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN (
      'pending', 'running', 'succeeded',
      'failed', 'unconfirmed'
    )),
  evidence_json TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (repository, operation_id),
  FOREIGN KEY (repository, operation_id)
    REFERENCES delivery_operations(repository, id),
  CHECK (
    state NOT IN ('succeeded', 'failed')
    OR (
      workflow_id IS NOT NULL
      AND run_id IS NOT NULL
      AND run_attempt IS NOT NULL
      AND evidence_json IS NOT NULL
    )
  )
);
