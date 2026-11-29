CREATE TABLE IF NOT EXISTS workspace_checkpoints (
  repository TEXT NOT NULL,
  workspace TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision > 0),
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (repository, workspace, revision)
);
