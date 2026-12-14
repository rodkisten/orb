export type OrbStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "blocked"
  | "paused"
  | "cancelled"
  | "partial";

export type OrbErrorCode =
  | "INVALID_INPUT"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "UNSUPPORTED_CAPABILITY"
  | "STALE_HEAD"
  | "CONCURRENT_MUTATION"
  | "DIRTY_WORKTREE"
  | "WORKTREE_LIMIT"
  | "LOCK_CONTENTION"
  | "TIMEOUT"
  | "CANCELLED"
  | "PROCESS_FAILURE"
  | "DEPENDENCY_FAILURE"
  | "VALIDATION_FAILURE"
  | "SERVICE_UNAVAILABLE"
  | "AMBIGUOUS_OUTCOME"
  | "RECOVERY_REQUIRED"
  | "IDEMPOTENCY_CONFLICT"
  | "INTERNAL_FAILURE";

export interface OrbError {
  code: OrbErrorCode;
  message: string;
  retryable: boolean;
  outcomeConfirmed: boolean;
  details: unknown;
}

export interface OrbResult<T = unknown> {
  version: 1;
  operationId: string;
  traceId: string;
  status: OrbStatus;
  durationMs: number;
  exitCode: number | null;
  data: T | null;
  error: OrbError | null;
  diagnostics: unknown[];
  artifacts: unknown[];
  evidence: unknown[];
  nextActions: unknown[];
  retryable: boolean;
  resumeRequired: boolean;
  nextCursor: string | null;
}

export type OrbResultInput<T = unknown> = Pick<
  OrbResult<T>,
  "operationId" | "traceId" | "status"
> &
  Partial<
    Omit<
      OrbResult<T>,
      "version" | "operationId" | "traceId" | "status" | "error" | "retryable"
    >
  > & {
    error?: unknown;
  };

export const PROTOCOL_VERSION: 1;
export const STATUSES: readonly OrbStatus[];
export const ERROR_CODES: readonly OrbErrorCode[];

export class OrbProtocolError extends Error {
  constructor(
    code: OrbErrorCode,
    message: string,
    options?: Partial<Omit<OrbError, "code" | "message">>,
  );

  code: OrbErrorCode;
  retryable: boolean;
  outcomeConfirmed: boolean;
  details: unknown;
  toJSON(): OrbError;
}

export function redactString(value: string): string;
export function redact(value: unknown): unknown;
export function normalizeError(error: unknown): OrbError;
export function isTerminal(status: OrbStatus): boolean;
export function assertOrbResult<T>(result: OrbResult<T>): OrbResult<T>;
export function assertOrbResult(result: unknown): OrbResult;
export function createOrbResult<T = unknown>(
  input: OrbResultInput<T>,
): OrbResult<T>;
export function serializeOrbResult(result: OrbResult): string;
export function parseOrbResult(json: string): OrbResult;
