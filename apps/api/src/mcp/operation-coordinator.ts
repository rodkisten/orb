import {
  createOrbResult,
  OrbProtocolError,
} from "../../../../core/protocol/result.mjs";

import {
  OperationJournal,
  type OperationRecord,
  type OperationLease,
  type OperationInput,
} from "./operation-journal";

import { assertLeaseDuration } from "./operation-state";

export type HandlerOutcome =
  | {
      state: "succeeded";
      evidence: unknown[];
    }
  | {
      state: "failed";
      error: unknown;
      evidence?: unknown[];
      retryable: boolean;
    }
  | {
      state: "blocked";
      error: unknown;
      evidence?: unknown[];
      outcomeConfirmed: boolean;
    }
  | {
      state: "paused" | "cancelled";
      evidence?: unknown[];
    };

export interface OperationContext {
  readonly repository: string;
  readonly operationId: string;
  readonly traceId: string;
  readonly attempt: number;
  readonly fence: number;
  readonly signal: AbortSignal;
  readonly input: unknown;
  readonly checkpointData: unknown;

  checkpoint(data: unknown, evidence?: unknown[]): Promise<void>;

  control(): Promise<"none" | "pause" | "cancel">;

  renew(): Promise<void>;
}

export type OperationHandler = (
  context: OperationContext,
) => Promise<HandlerOutcome>;

export interface CoordinatorOptions {
  leaseMs?: number;
  now?: () => number;
}

export function operationResult(row: OperationRecord) {
  const evidence = JSON.parse(row.evidence_json);
  const persistedError = JSON.parse(row.error_json);

  const ambiguous = !row.outcome_confirmed;

  const requiresError =
    row.state === "failed" || row.state === "cancelled" || ambiguous;

  const error = requiresError
    ? new OrbProtocolError(
        ambiguous
          ? "AMBIGUOUS_OUTCOME"
          : row.state === "cancelled"
            ? "CANCELLED"
            : "PROCESS_FAILURE",
        ambiguous
          ? "Operation requires reconciliation"
          : row.state === "cancelled"
            ? "Operation cancelled"
            : "Operation failed",
        {
          retryable: !ambiguous && !!row.retryable,
          outcomeConfirmed: !ambiguous,
          details: persistedError,
        },
      )
    : undefined;

  const nextActions: unknown[] = [];

  if (ambiguous) {
    nextActions.push({ action: "reconcile" });
  } else if (row.state === "paused" || row.state === "blocked") {
    nextActions.push({ action: "resume" });
  } else if (row.state === "failed" && row.retryable) {
    nextActions.push({ action: "retry" });
  } else if (row.state === "running" || row.state === "queued") {
    nextActions.push({ action: "status" });
  }

  return createOrbResult({
    operationId: row.id,
    traceId: row.trace_id,
    status: row.state,
    durationMs: Math.max(0, row.updated_at - row.created_at),
    error,
    evidence,
    nextActions,
    data: {
      repository: row.repository,
      kind: row.kind,
      revision: row.revision,
      attempt: row.attempt,
      fence: row.fence,
      control: row.control,
      checkpoint: JSON.parse(row.checkpoint_json),
      outcomeConfirmed: !ambiguous,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    },
  });
}

export class OperationCoordinator {
  private readonly leaseMs: number;
  private readonly now: () => number;
  private readonly handlers: ReadonlyMap<string, OperationHandler>;

  constructor(
    private readonly journal: OperationJournal,
    handlers: ReadonlyMap<string, OperationHandler>,
    options: CoordinatorOptions = {},
  ) {
    this.handlers = new Map(handlers);
    this.leaseMs = options.leaseMs ?? 180000;
    this.now = options.now ?? Date.now;

    assertLeaseDuration(this.leaseMs);
  }

  async start(input: OperationInput) {
    if (!this.handlers.has(input.kind)) {
      throw new Error("OPERATION_UNSUPPORTED_KIND");
    }

    const { row } = await this.journal.claim(input, this.now());

    return operationResult(row);
  }

  async status(repository: string, id: string) {
    let row = await this.journal.require(repository, id);

    if (
      row.state === "running" &&
      row.lease_until !== null &&
      row.lease_until <= this.now()
    ) {
      await this.journal.recoverExpired(row, this.now());
      row = await this.journal.require(repository, id);
    }

    return operationResult(row);
  }

  async control(repository: string, id: string, control: "pause" | "cancel") {
    const row = await this.journal.require(repository, id);

    if (
      row.control === control ||
      (control === "pause" && row.state === "paused") ||
      (control === "cancel" && row.state === "cancelled")
    ) {
      return operationResult(row);
    }

    await this.journal.requestControl(row, control, this.now());

    return this.status(repository, id);
  }

  async resume(repository: string, id: string) {
    return this.requeue(repository, id, "resume");
  }

  async retry(repository: string, id: string) {
    return this.requeue(repository, id, "retry");
  }

  private async requeue(
    repository: string,
    id: string,
    mode: "resume" | "retry",
  ) {
    const row = await this.journal.require(repository, id);

    if (row.state !== "queued") {
      await this.journal.requeue(row, mode, this.now());
    }

    return this.status(repository, id);
  }

  async advance(repository: string, id: string) {
    const initial = await this.journal.require(repository, id);

    if (initial.state !== "queued") {
      return this.status(repository, id);
    }

    const handler = this.handlers.get(initial.kind);

    if (!handler) {
      throw new Error("OPERATION_UNSUPPORTED_KIND");
    }

    const acquired = await this.journal.acquire(
      initial,
      this.leaseMs,
      this.now(),
    );

    if (!acquired) {
      return this.status(repository, id);
    }

    let lease: OperationLease = acquired;
    let lostLease = false;

    const abort = new AbortController();

    const invalidate = () => {
      lostLease = true;
      abort.abort();
    };

    const current = async () => {
      const row = await this.journal.require(repository, id);

      if (
        lostLease ||
        row.state !== "running" ||
        row.fence !== lease.fence ||
        row.lease_token !== lease.token ||
        row.lease_until === null ||
        row.lease_until <= this.now()
      ) {
        invalidate();
        throw new Error("OPERATION_LEASE_LOST");
      }

      return row;
    };

    const renewal: {
      pending: Promise<void> | null;
    } = { pending: null };

    const renew = async () => {
      if (renewal.pending) return renewal.pending;

      renewal.pending = (async () => {
        try {
          const row = await current();

          const next = await this.journal.renew(
            row,
            lease,
            this.leaseMs,
            this.now(),
          );

          if (!next) {
            throw new Error("OPERATION_LEASE_LOST");
          }

          lease = next;

          if (row.control !== "none") {
            abort.abort();
          }
        } catch (error) {
          invalidate();
          throw error;
        }
      })();

      try {
        await renewal.pending;
      } finally {
        renewal.pending = null;
      }
    };

    const heartbeat = setInterval(
      () => {
        void renew().catch(invalidate);
      },
      Math.max(250, Math.floor(this.leaseMs / 3)),
    );

    let outcome: HandlerOutcome;

    try {
      const row = await current();

      const context: OperationContext = {
        repository: row.repository,
        operationId: row.id,
        traceId: row.trace_id,
        attempt: row.attempt,
        fence: lease.fence,
        signal: abort.signal,
        input: JSON.parse(row.input_json),
        checkpointData: JSON.parse(row.checkpoint_json),

        renew,

        control: async () => {
          const latest = await current();

          if (latest.control !== "none") {
            abort.abort();
          }

          return latest.control;
        },

        checkpoint: async (data, evidence) => {
          const latest = await current();

          const saved = await this.journal.checkpoint(
            latest,
            lease,
            data,
            evidence,
            this.now(),
          );

          if (!saved) {
            throw new Error("OPERATION_CHECKPOINT_CONFLICT");
          }
        },
      };

      if (row.control === "pause") {
        outcome = { state: "paused" };
      } else if (row.control === "cancel") {
        outcome = { state: "cancelled" };
      } else {
        outcome = await handler(context);
      }
    } catch {
      // An exception does not prove whether a mutation happened.
      outcome = {
        state: "blocked",
        outcomeConfirmed: false,
        error: {
          code: "AMBIGUOUS_OUTCOME",
          message: "Handler execution could not be confirmed",
        },
      };
    } finally {
      clearInterval(heartbeat);

      const pendingRenewal = renewal.pending;

      if (pendingRenewal) {
        await pendingRenewal.catch(invalidate);
      }
    }

    if (lostLease) {
      return this.status(repository, id);
    }

    let latest: OperationRecord;

    try {
      latest = await current();
    } catch {
      return this.status(repository, id);
    }

    // A control request is not proof that external work stopped.
    // The handler must explicitly acknowledge it.
    if (
      (latest.control === "pause" && outcome.state !== "paused") ||
      (latest.control === "cancel" && outcome.state !== "cancelled")
    ) {
      return operationResult(latest);
    }

    const saved = await this.journal.finish(latest, lease, outcome, this.now());

    if (!saved) {
      return this.status(repository, id);
    }

    return this.status(repository, id);
  }
}
