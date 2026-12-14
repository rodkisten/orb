CREATE TABLE IF NOT EXISTS development_operations (
  repository TEXT NOT NULL,
  id TEXT NOT NULL,
  kind TEXT NOT NULL,
  digest TEXT NOT NULL CHECK(length(digest) = 64),
  trace_id TEXT NOT NULL,

  state TEXT NOT NULL DEFAULT 'queued'
    CHECK(state IN (
      'queued',
      'running',
      'paused',
      'blocked',
      'succeeded',
      'failed',
      'cancelled'
    )),

  revision INTEGER NOT NULL DEFAULT 0
    CHECK(revision >= 0),

  attempt INTEGER NOT NULL DEFAULT 0
    CHECK(attempt >= 0),

  fence INTEGER NOT NULL DEFAULT 0
    CHECK(fence >= 0),

  lease_token TEXT,
  lease_until INTEGER,

  control TEXT NOT NULL DEFAULT 'none'
    CHECK(control IN ('none', 'pause', 'cancel')),

  input_json TEXT NOT NULL
    CHECK(json_valid(input_json)),

  checkpoint_json TEXT NOT NULL DEFAULT 'null'
    CHECK(json_valid(checkpoint_json)),

  evidence_json TEXT NOT NULL DEFAULT '[]'
    CHECK(
      json_valid(evidence_json)
      AND json_type(evidence_json) = 'array'
    ),

  error_json TEXT NOT NULL DEFAULT 'null'
    CHECK(json_valid(error_json)),

  outcome_confirmed INTEGER NOT NULL DEFAULT 1
    CHECK(outcome_confirmed IN (0, 1)),

  retryable INTEGER NOT NULL DEFAULT 0
    CHECK(retryable IN (0, 1)),

  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,

  PRIMARY KEY(repository, id),

  CHECK(
    (lease_token IS NULL AND lease_until IS NULL)
    OR
    (lease_token IS NOT NULL AND lease_until IS NOT NULL)
  ),

  CHECK(
    state = 'running'
    OR lease_token IS NULL
  ),

  CHECK(
    outcome_confirmed = 1
    OR retryable = 0
  ),

  CHECK(
    state <> 'succeeded'
    OR (
      json_array_length(evidence_json) > 0
      AND outcome_confirmed = 1
      AND retryable = 0
      AND error_json = 'null'
    )
  )
);

CREATE INDEX IF NOT EXISTS development_operations_history
  ON development_operations(
    repository,
    updated_at DESC,
    id
  );

CREATE INDEX IF NOT EXISTS development_operations_recovery
  ON development_operations(state, lease_until);

CREATE TABLE IF NOT EXISTS development_operation_events (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  repository TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  state TEXT NOT NULL,
  event_type TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  fence INTEGER NOT NULL,
  control TEXT NOT NULL,
  created_at INTEGER NOT NULL,

  UNIQUE(repository, operation_id, revision),

  FOREIGN KEY(repository, operation_id)
    REFERENCES development_operations(repository, id)
);

CREATE INDEX IF NOT EXISTS development_operation_events_cursor
  ON development_operation_events(
    repository,
    operation_id,
    sequence
  );

CREATE TRIGGER IF NOT EXISTS development_operation_created
AFTER INSERT ON development_operations
BEGIN
  INSERT INTO development_operation_events (
    repository,
    operation_id,
    revision,
    state,
    event_type,
    attempt,
    fence,
    control,
    created_at
  ) VALUES (
    NEW.repository,
    NEW.id,
    NEW.revision,
    NEW.state,
    'created',
    NEW.attempt,
    NEW.fence,
    NEW.control,
    NEW.created_at
  );
END;

CREATE TRIGGER IF NOT EXISTS development_operation_updated
AFTER UPDATE ON development_operations
WHEN NEW.revision > OLD.revision
BEGIN
  INSERT INTO development_operation_events (
    repository,
    operation_id,
    revision,
    state,
    event_type,
    attempt,
    fence,
    control,
    created_at
  ) VALUES (
    NEW.repository,
    NEW.id,
    NEW.revision,
    NEW.state,
    CASE
      WHEN NEW.state <> OLD.state THEN 'transition'
      WHEN NEW.control <> OLD.control THEN 'control'
      WHEN NEW.fence <> OLD.fence THEN 'lease'
      WHEN NEW.checkpoint_json <> OLD.checkpoint_json
        THEN 'checkpoint'
      WHEN NEW.evidence_json <> OLD.evidence_json
        THEN 'evidence'
      ELSE 'updated'
    END,
    NEW.attempt,
    NEW.fence,
    NEW.control,
    NEW.updated_at
  );
END;
