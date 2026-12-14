import { OperationJournal, type OperationRecord } from './operation-journal';

import { operationResult } from './operation-coordinator';

export interface ReconciliationProof {
  operationId: string;
  repository: string;
  fence: number;
  state: 'succeeded' | 'failed' | 'cancelled';
  evidence: unknown[];
  error?: unknown;
  retryable?: boolean;
}

export interface ReconciliationContext {
  repository: string;
  operationId: string;
  traceId: string;
  fence: number;
  attempt: number;
  input: unknown;
  checkpoint: unknown;
}

/**
 * Providers observe existing execution state.
 * They must never submit or replay a mutation.
 */
export type ReconciliationProvider = (
  context: ReconciliationContext,
) => Promise<ReconciliationProof | null>;

export class OperationReconciler {
  private readonly providers: ReadonlyMap<string, ReconciliationProvider>;

  constructor(
    private readonly journal: OperationJournal,
    providers: ReadonlyMap<string, ReconciliationProvider>,
  ) {
    this.providers = new Map(providers);
  }

  async reconcile(repository: string, operationId: string) {
    const row = await this.journal.require(repository, operationId);

    if (row.state !== 'blocked' || row.outcome_confirmed !== 0) {
      return operationResult(row);
    }

    const provider = this.providers.get(row.kind);

    if (!provider) {
      return operationResult(row);
    }

    let proof: ReconciliationProof | null;

    try {
      proof = await provider(this.context(row));
    } catch {
      // Provider unavailability does not prove an outcome.
      return operationResult(await this.journal.require(repository, operationId));
    }

    if (!proof) {
      return operationResult(await this.journal.require(repository, operationId));
    }

    await this.journal.reconcile(row, proof);

    return operationResult(await this.journal.require(repository, operationId));
  }

  private context(row: OperationRecord): ReconciliationContext {
    return {
      repository: row.repository,
      operationId: row.id,
      traceId: row.trace_id,
      fence: row.fence,
      attempt: row.attempt,
      input: JSON.parse(row.input_json),
      checkpoint: JSON.parse(row.checkpoint_json),
    };
  }
}
