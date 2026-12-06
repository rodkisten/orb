CREATE TABLE IF NOT EXISTS delivery_operations (
  id TEXT NOT NULL,
  repository TEXT NOT NULL,
  digest TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK (state IN (
      'queued', 'publishing', 'published',
      'ci_pending', 'ci_running', 'ci_succeeded',
      'deploy_pending', 'deploy_running',
      'verifying', 'succeeded', 'failed', 'canceled'
    )),
  revision INTEGER NOT NULL DEFAULT 0
    CHECK (revision >= 0),
  commit_sha TEXT
    CHECK (
      commit_sha IS NULL OR (
        length(commit_sha) = 40
        AND commit_sha NOT GLOB '*[^a-f0-9]*'
      )
    ),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (repository, id),
  CHECK (
    state IN ('queued', 'publishing', 'failed', 'canceled')
    OR commit_sha IS NOT NULL
  )
);

CREATE INDEX IF NOT EXISTS delivery_operations_state
  ON delivery_operations(state, updated_at);

CREATE INDEX IF NOT EXISTS delivery_operations_repository
  ON delivery_operations(repository, updated_at DESC);
