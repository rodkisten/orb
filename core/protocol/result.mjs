export const PROTOCOL_VERSION = 1;

export const STATUSES = Object.freeze([
  'queued',
  'running',
  'succeeded',
  'failed',
  'blocked',
  'paused',
  'cancelled',
  'partial',
]);

export const ERROR_CODES = Object.freeze([
  'INVALID_INPUT',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'UNSUPPORTED_CAPABILITY',
  'STALE_HEAD',
  'CONCURRENT_MUTATION',
  'DIRTY_WORKTREE',
  'WORKTREE_LIMIT',
  'LOCK_CONTENTION',
  'TIMEOUT',
  'CANCELLED',
  'PROCESS_FAILURE',
  'DEPENDENCY_FAILURE',
  'VALIDATION_FAILURE',
  'SERVICE_UNAVAILABLE',
  'AMBIGUOUS_OUTCOME',
  'RECOVERY_REQUIRED',
  'IDEMPOTENCY_CONFLICT',
  'INTERNAL_FAILURE',
]);

const terminal = new Set([
  'succeeded',
  'failed',
  'cancelled',
]);

const errorStatuses = new Set([
  'failed',
  'blocked',
  'cancelled',
  'partial',
]);

const secretKey =
  /(?:password|passwd|secret|token|authorization|cookie|credential|api[_-]?key|private[_-]?key)/i;

const secretPatterns = [
  /\bBearer\s+[^\s"',;]+/gi,
  /\b(?:ghp_|gho_|ghs_|github_pat_|sk_live_|sk_test_)[a-zA-Z0-9_-]+/g,
  /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,
  /((?:password|secret|token|api[_-]?key)\s*[:=]\s*)[^\s"',;]+/gi,
];

export function redactString(value) {
  let output = value;

  for (const pattern of secretPatterns) {
    output = output.replace(pattern, '[REDACTED]');
  }

  return output;
}

export function redact(value, ancestors = new WeakSet(), depth = 0) {
  if (depth > 32) return '[DEPTH_LIMIT]';

  if (typeof value === 'string') {
    return redactString(value);
  }

  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (value === undefined) return null;

  if (typeof value === 'function' || typeof value === 'symbol') {
    return null;
  }

  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (ancestors.has(value)) return '[CIRCULAR]';

  ancestors.add(value);

  try {
    if (Array.isArray(value)) {
      return value.map((item) =>
        redact(item, ancestors, depth + 1),
      );
    }

    if (value instanceof Error) {
      return {
        name: value.name,
        message: redactString(value.message),
      };
    }

    if (value instanceof Date) {
      return Number.isFinite(value.getTime())
        ? value.toISOString()
        : null;
    }

    const output = Object.create(null);

    for (const [key, item] of Object.entries(value)) {
      if (
        key === '__proto__' ||
        key === 'constructor' ||
        key === 'prototype'
      ) continue;

      output[key] = secretKey.test(key)
        ? '[REDACTED]'
        : redact(item, ancestors, depth + 1);
    }

    return output;
  } finally {
    ancestors.delete(value);
  }
}

export class OrbProtocolError extends Error {
  constructor(code, message, options = {}) {
    if (!ERROR_CODES.includes(code)) {
      throw new TypeError('Unknown Orb error code');
    }

    super(redactString(String(message)));

    this.name = 'OrbProtocolError';
    this.code = code;
    this.retryable = options.retryable === true;
    this.outcomeConfirmed =
      options.outcomeConfirmed !== false;
    this.details = redact(options.details ?? null);
  }

  toJSON() {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      outcomeConfirmed: this.outcomeConfirmed,
      details: this.details,
    };
  }
}

export function normalizeError(error) {
  if (error instanceof OrbProtocolError) {
    return error.toJSON();
  }

  if (
    error &&
    typeof error === 'object' &&
    ERROR_CODES.includes(error.code)
  ) {
    return new OrbProtocolError(
      error.code,
      error.message ?? error.code,
      error,
    ).toJSON();
  }

  return new OrbProtocolError(
    'INTERNAL_FAILURE',
    'An unexpected internal failure occurred',
    { outcomeConfirmed: false },
  ).toJSON();
}

function assert(condition, message) {
  if (!condition) throw new TypeError(message);
}

function validId(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 128 &&
    /^[a-zA-Z0-9_.:-]+$/.test(value)
  );
}

export function isTerminal(status) {
  return terminal.has(status);
}

export function assertOrbResult(result) {
  assert(
    result && typeof result === 'object' &&
      !Array.isArray(result),
    'Expected OrbResult object',
  );

  assert(
    result.version === PROTOCOL_VERSION,
    'Unsupported protocol version',
  );

  assert(validId(result.operationId), 'Invalid operationId');
  assert(validId(result.traceId), 'Invalid traceId');

  assert(
    STATUSES.includes(result.status),
    'Invalid operation status',
  );

  assert(
    Number.isFinite(result.durationMs) &&
      result.durationMs >= 0,
    'Invalid durationMs',
  );

  assert(
    result.exitCode === null ||
      Number.isInteger(result.exitCode),
    'Invalid exitCode',
  );

  assert(
    Object.hasOwn(result, 'data'),
    'Missing result data',
  );

  for (const key of [
    'diagnostics',
    'artifacts',
    'evidence',
    'nextActions',
  ]) {
    assert(Array.isArray(result[key]), `Invalid ${key}`);
  }

  assert(
    typeof result.retryable === 'boolean',
    'Invalid retryable flag',
  );

  assert(
    typeof result.resumeRequired === 'boolean',
    'Invalid resumeRequired flag',
  );

  assert(
    result.nextCursor === null ||
      (
        typeof result.nextCursor === 'string' &&
        result.nextCursor.length <= 4096
      ),
    'Invalid nextCursor',
  );

  if (result.error !== null) {
    assert(
      result.error &&
        typeof result.error === 'object' &&
        ERROR_CODES.includes(result.error.code),
      'Invalid error code',
    );

    assert(
      typeof result.error.message === 'string',
      'Invalid error message',
    );

    assert(
      typeof result.error.retryable === 'boolean' &&
      typeof result.error.outcomeConfirmed === 'boolean',
      'Invalid error flags',
    );

    assert(
      result.retryable === result.error.retryable,
      'Inconsistent retryable flag',
    );

    assert(
      errorStatuses.has(result.status),
      'Error incompatible with operation status',
    );

    if (!result.error.outcomeConfirmed) {
      assert(
        result.resumeRequired,
        'Ambiguous outcomes require reconciliation',
      );
    }
  }

  if (result.status === 'succeeded') {
    assert(result.error === null, 'Success cannot contain error');

    assert(
      result.exitCode === null || result.exitCode === 0,
      'Success cannot contain failing exit code',
    );

    assert(
      result.evidence.length > 0,
      'Success requires evidence',
    );

    assert(
      !result.resumeRequired && !result.retryable,
      'Success cannot require retry or resume',
    );
  }

  if (result.status === 'failed') {
    assert(result.error !== null, 'Failure requires error');
  }

  if (!isTerminal(result.status)) {
    assert(
      result.resumeRequired,
      'Nonterminal operation requires continuation',
    );
  }

  return result;
}

export function createOrbResult(input) {
  const error = input.error == null
    ? null
    : normalizeError(input.error);

  const result = {
    version: PROTOCOL_VERSION,
    operationId: input.operationId,
    traceId: input.traceId,
    status: input.status,
    durationMs: input.durationMs ?? 0,
    exitCode: input.exitCode ?? null,
    data: redact(input.data ?? null),
    error,
    diagnostics: redact(input.diagnostics ?? []),
    artifacts: redact(input.artifacts ?? []),
    evidence: redact(input.evidence ?? []),
    nextActions: redact(input.nextActions ?? []),
    retryable: error?.retryable ?? false,
    resumeRequired:
      input.resumeRequired ??
      (
        !isTerminal(input.status) ||
        error?.outcomeConfirmed === false
      ),
    nextCursor: input.nextCursor ?? null,
  };

  return assertOrbResult(result);
}

export function serializeOrbResult(result) {
  assertOrbResult(result);
  return JSON.stringify(redact(result));
}

export function parseOrbResult(json) {
  return assertOrbResult(JSON.parse(json));
}
