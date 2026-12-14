import {
  assertLeaseDuration,
  assertOperationIdentity,
  assertOperationTransition,
  type OperationControl,
  type OperationState,
} from './operation-state';

import { redact } from '../../../../core/protocol/result.mjs';

export interface OperationRecord {
  repository: string;
  id: string;
  kind: string;
  digest: string;
  trace_id: string;
  state: OperationState;
  revision: number;
  attempt: number;
  fence: number;
  lease_token: string | null;
  lease_until: number | null;
  control: OperationControl;
  input_json: string;
  checkpoint_json: string;
  evidence_json: string;
  error_json: string;
  outcome_confirmed: number;
  retryable: number;
  created_at: number;
  updated_at: number;
}

export interface OperationLease {
  token: string;
  fence: number;
  until: number;
}

export interface OperationEvent {
  sequence: number;
  repository: string;
  operation_id: string;
  revision: number;
  state: OperationState;
  event_type: string;
  attempt: number;
  fence: number;
  control: OperationControl;
  created_at: number;
}

export interface OperationInput {
  repository: string;
  id: string;
  kind: string;
  input: unknown;
}

interface FinishOptions {
  state: 'succeeded' | 'failed' | 'blocked' | 'paused' | 'cancelled';

  evidence?: unknown[];
  error?: unknown;
  outcomeConfirmed?: boolean;
  retryable?: boolean;
}

const MAX_JSON_BYTES = 256 * 1024;

function boundedJson(value: unknown): string {
  const json = JSON.stringify(value ?? null);

  if (typeof json !== 'string' || new TextEncoder().encode(json).length > MAX_JSON_BYTES) {
    throw new Error('OPERATION_PAYLOAD_TOO_LARGE');
  }

  return json;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }

  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)]),
    );
  }

  return value;
}

async function digestOf(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(boundedJson(canonical(value)));

  const hash = await crypto.subtle.digest('SHA-256', bytes);

  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export class OperationJournal {
  constructor(private readonly db: D1Database) {}

  async get(repository: string, id: string): Promise<OperationRecord | null> {
    assertOperationIdentity(repository, id);

    return this.db
      .prepare(
        `
      SELECT *
      FROM development_operations
      WHERE repository = ? AND id = ?
    `,
      )
      .bind(repository.toLowerCase(), id)
      .first<OperationRecord>();
  }

  async require(repository: string, id: string): Promise<OperationRecord> {
    const row = await this.get(repository, id);

    if (!row) {
      throw new Error('OPERATION_NOT_FOUND');
    }

    return row;
  }

  async claim(input: OperationInput, now = Date.now()) {
    assertOperationIdentity(input.repository, input.id);

    if (!/^[a-z][a-z0-9_.-]{0,63}$/.test(input.kind)) {
      throw new Error('OPERATION_INVALID_KIND');
    }

    const repository = input.repository.toLowerCase();

    // Persist only non-sensitive operation metadata.
    // Executable inputs must be reconstructed by a trusted
    // handler from authorized references.
    const inputJson = boundedJson(redact(input.input));

    const digest = await digestOf({
      kind: input.kind,
      input: input.input,
    });

    const result = await this.db
      .prepare(
        `
      INSERT INTO development_operations (
        repository,
        id,
        kind,
        digest,
        trace_id,
        input_json,
        created_at,
        updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(repository, id) DO NOTHING
    `,
      )
      .bind(repository, input.id, input.kind, digest, crypto.randomUUID(), inputJson, now, now)
      .run();

    const row = await this.require(repository, input.id);

    if (row.digest !== digest) {
      throw new Error('OPERATION_IDEMPOTENCY_CONFLICT');
    }

    return {
      acquired: result.meta.changes === 1,
      row,
    };
  }

  async acquire(
    row: OperationRecord,
    durationMs = 180000,
    now = Date.now(),
  ): Promise<OperationLease | null> {
    assertLeaseDuration(durationMs);

    const token = crypto.randomUUID();
    const until = now + durationMs;

    // Expired running operations must reconcile their
    // previous attempt before a new execution is allowed.
    const result = await this.db
      .prepare(
        `
      UPDATE development_operations
      SET
        state = 'running',
        revision = revision + 1,
        attempt = attempt + 1,
        fence = fence + 1,
        lease_token = ?,
        lease_until = ?,
        updated_at = ?
      WHERE repository = ?
        AND id = ?
        AND revision = ?
        AND state = 'queued'
        AND control = 'none'
        AND lease_token IS NULL
    `,
      )
      .bind(token, until, now, row.repository, row.id, row.revision)
      .run();

    if (result.meta.changes !== 1) {
      return null;
    }

    return {
      token,
      until,
      fence: row.fence + 1,
    };
  }

  async renew(
    row: OperationRecord,
    lease: OperationLease,
    durationMs = 180000,
    now = Date.now(),
  ): Promise<OperationLease | null> {
    assertLeaseDuration(durationMs);

    const until = now + durationMs;

    const result = await this.db
      .prepare(
        `
      UPDATE development_operations
      SET
        lease_until = ?,
        updated_at = ?
      WHERE repository = ?
        AND id = ?
        AND state = 'running'
        AND fence = ?
        AND lease_token = ?
        AND lease_until > ?
    `,
      )
      .bind(until, now, row.repository, row.id, lease.fence, lease.token, now)
      .run();

    return result.meta.changes === 1 ? { ...lease, until } : null;
  }

  async checkpoint(
    row: OperationRecord,
    lease: OperationLease,
    checkpoint: unknown,
    evidence?: unknown[],
    now = Date.now(),
  ): Promise<boolean> {
    const checkpointJson = boundedJson(redact(checkpoint));

    const evidenceJson = evidence === undefined ? row.evidence_json : boundedJson(redact(evidence));

    const result = await this.db
      .prepare(
        `
      UPDATE development_operations
      SET
        checkpoint_json = ?,
        evidence_json = ?,
        revision = revision + 1,
        updated_at = ?
      WHERE repository = ?
        AND id = ?
        AND revision = ?
        AND state = 'running'
        AND fence = ?
        AND lease_token = ?
        AND lease_until > ?
    `,
      )
      .bind(
        checkpointJson,
        evidenceJson,
        now,
        row.repository,
        row.id,
        row.revision,
        lease.fence,
        lease.token,
        now,
      )
      .run();

    return result.meta.changes === 1;
  }

  async finish(
    row: OperationRecord,
    lease: OperationLease,
    options: FinishOptions,
    now = Date.now(),
  ): Promise<boolean> {
    assertOperationTransition('running', options.state);

    const confirmed = options.outcomeConfirmed !== false;
    const retryable = options.retryable === true;

    if (!confirmed && retryable) {
      throw new Error('OPERATION_AMBIGUOUS_RETRY');
    }

    if (options.state === 'succeeded' && (!confirmed || retryable || options.error != null)) {
      throw new Error('OPERATION_INVALID_SUCCESS');
    }

    if (options.state === 'failed' && options.error == null) {
      throw new Error('OPERATION_ERROR_REQUIRED');
    }

    const evidence =
      options.evidence === undefined ? JSON.parse(row.evidence_json) : options.evidence;

    if (options.state === 'succeeded' && (!Array.isArray(evidence) || evidence.length === 0)) {
      throw new Error('OPERATION_EVIDENCE_REQUIRED');
    }

    const result = await this.db
      .prepare(
        `
      UPDATE development_operations
      SET
        state = ?,
        evidence_json = ?,
        error_json = ?,
        outcome_confirmed = ?,
        retryable = ?,
        lease_token = NULL,
        lease_until = NULL,
        control = 'none',
        revision = revision + 1,
        updated_at = ?
      WHERE repository = ?
        AND id = ?
        AND revision = ?
        AND state = 'running'
        AND fence = ?
        AND lease_token = ?
        AND lease_until > ?
        AND (
          control = 'none'
          OR (control = 'pause' AND ? = 'paused')
          OR (control = 'cancel' AND ? = 'cancelled')
        )
    `,
      )
      .bind(
        options.state,
        boundedJson(redact(evidence)),
        boundedJson(redact(options.error ?? null)),
        confirmed ? 1 : 0,
        retryable ? 1 : 0,
        now,
        row.repository,
        row.id,
        row.revision,
        lease.fence,
        lease.token,
        now,
        options.state,
        options.state,
      )
      .run();

    return result.meta.changes === 1;
  }

  async requestControl(
    row: OperationRecord,
    control: 'pause' | 'cancel',
    now = Date.now(),
  ): Promise<boolean> {
    const next = control === 'pause' ? 'paused' : 'cancelled';

    if (row.state === 'running') {
      // Cancellation supersedes pause, never the reverse.
      const result = await this.db
        .prepare(
          `
        UPDATE development_operations
        SET
          control = ?,
          revision = revision + 1,
          updated_at = ?
        WHERE repository = ?
          AND id = ?
          AND revision = ?
          AND state = 'running'
          AND control <> 'cancel'
          AND control <> ?
      `,
        )
        .bind(control, now, row.repository, row.id, row.revision, control)
        .run();

      return result.meta.changes === 1;
    }

    assertOperationTransition(row.state, next);

    if (!row.outcome_confirmed) {
      throw new Error('OPERATION_RECONCILIATION_REQUIRED');
    }

    const result = await this.db
      .prepare(
        `
      UPDATE development_operations
      SET
        state = ?,
        control = 'none',
        revision = revision + 1,
        updated_at = ?
      WHERE repository = ?
        AND id = ?
        AND revision = ?
        AND lease_token IS NULL
        AND outcome_confirmed = 1
    `,
      )
      .bind(next, now, row.repository, row.id, row.revision)
      .run();

    return result.meta.changes === 1;
  }

  async recoverExpired(row: OperationRecord, now = Date.now()): Promise<boolean> {
    // An expired lease is not evidence of failure.
    // Never automatically replay an interrupted mutation.
    const result = await this.db
      .prepare(
        `
      UPDATE development_operations
      SET
        state = 'blocked',
        outcome_confirmed = 0,
        retryable = 0,
        error_json = ?,
        lease_token = NULL,
        lease_until = NULL,
        revision = revision + 1,
        updated_at = ?
      WHERE repository = ?
        AND id = ?
        AND revision = ?
        AND state = 'running'
        AND lease_until <= ?
    `,
      )
      .bind(
        JSON.stringify({
          code: 'AMBIGUOUS_OUTCOME',
          message: 'Execution lease expired',
        }),
        now,
        row.repository,
        row.id,
        row.revision,
        now,
      )
      .run();

    return result.meta.changes === 1;
  }

  /**
   * Internal reconciliation boundary.
   *
   * Callers must obtain authoritative evidence from
   * the original execution provider before invoking this.
   * Never expose this method directly as a public MCP tool.
   */
  async reconcile(
    row: OperationRecord,
    proof: {
      operationId: string;
      repository: string;
      fence: number;
      state: 'succeeded' | 'failed' | 'cancelled';
      evidence: unknown[];
      error?: unknown;
      retryable?: boolean;
    },
    now = Date.now(),
  ): Promise<boolean> {
    if (row.state !== 'blocked' || row.outcome_confirmed !== 0 || row.lease_token !== null) {
      throw new Error('OPERATION_NOT_RECONCILABLE');
    }

    if (
      proof.operationId !== row.id ||
      proof.repository.toLowerCase() !== row.repository ||
      proof.fence !== row.fence
    ) {
      throw new Error('OPERATION_EVIDENCE_MISMATCH');
    }

    if (
      !['succeeded', 'failed', 'cancelled'].includes(proof.state) ||
      !Array.isArray(proof.evidence) ||
      proof.evidence.length === 0
    ) {
      throw new Error('OPERATION_EVIDENCE_REQUIRED');
    }

    if (proof.state === 'failed' && proof.error == null) {
      throw new Error('OPERATION_ERROR_REQUIRED');
    }

    if (proof.state !== 'failed' && (proof.retryable || proof.error != null)) {
      throw new Error('OPERATION_INVALID_RECONCILIATION');
    }

    const result = await this.db
      .prepare(`
      UPDATE development_operations
      SET
        state = ?,
        outcome_confirmed = 1,
        retryable = ?,
        evidence_json = ?,
        error_json = ?,
        control = 'none',
        revision = revision + 1,
        updated_at = ?
      WHERE repository = ?
        AND id = ?
        AND revision = ?
        AND fence = ?
        AND state = 'blocked'
        AND outcome_confirmed = 0
        AND lease_token IS NULL
    `)
      .bind(
        proof.state,
        proof.retryable === true ? 1 : 0,
        boundedJson(redact(proof.evidence)),
        boundedJson(redact(proof.error ?? null)),
        now,
        row.repository,
        row.id,
        row.revision,
        row.fence,
      )
      .run();

    return result.meta.changes === 1;
  }

  async requeue(
    row: OperationRecord,
    mode: 'resume' | 'retry',
    now = Date.now(),
  ): Promise<boolean> {
    if (!row.outcome_confirmed) {
      throw new Error('OPERATION_RECONCILIATION_REQUIRED');
    }

    if (mode === 'retry' && (row.state !== 'failed' || !row.retryable)) {
      throw new Error('OPERATION_NOT_RETRYABLE');
    }

    if (mode === 'resume' && !['paused', 'blocked'].includes(row.state)) {
      throw new Error('OPERATION_NOT_RESUMABLE');
    }

    assertOperationTransition(row.state, 'queued');

    const result = await this.db
      .prepare(
        `
      UPDATE development_operations
      SET
        state = 'queued',
        control = 'none',
        error_json = 'null',
        retryable = 0,
        revision = revision + 1,
        updated_at = ?
      WHERE repository = ?
        AND id = ?
        AND revision = ?
        AND state = ?
        AND lease_token IS NULL
        AND outcome_confirmed = 1
    `,
      )
      .bind(now, row.repository, row.id, row.revision, row.state)
      .run();

    return result.meta.changes === 1;
  }

  async history(repository: string, after = '', limit = 50) {
    assertOperationIdentity(repository, after || 'history');

    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new Error('OPERATION_INVALID_CURSOR');
    }

    const result = await this.db
      .prepare(
        `
      SELECT *
      FROM development_operations
      WHERE repository = ?
        AND id > ?
      ORDER BY id ASC
      LIMIT ?
    `,
      )
      .bind(repository.toLowerCase(), after, limit + 1)
      .all<OperationRecord>();

    const rows = result.results.slice(0, limit);

    return {
      rows,
      nextCursor: result.results.length > limit ? rows.at(-1)!.id : null,
    };
  }

  async events(repository: string, id: string, after = 0, limit = 100) {
    assertOperationIdentity(repository, id);

    if (
      !Number.isSafeInteger(after) ||
      after < 0 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 200
    ) {
      throw new Error('OPERATION_INVALID_CURSOR');
    }

    const result = await this.db
      .prepare(
        `
      SELECT *
      FROM development_operation_events
      WHERE repository = ?
        AND operation_id = ?
        AND sequence > ?
      ORDER BY sequence ASC
      LIMIT ?
    `,
      )
      .bind(repository.toLowerCase(), id, after, limit + 1)
      .all<OperationEvent>();

    const rows = result.results.slice(0, limit);

    return {
      events: rows,
      nextCursor: result.results.length > limit ? String(rows.at(-1)!.sequence) : null,
    };
  }
}
