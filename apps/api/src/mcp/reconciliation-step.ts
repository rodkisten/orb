import { ReconciliationJournal, type ReconciliationAttempt } from './reconciliation-journal';

type Gate = 'oxfmt' | 'oxlint' | 'typecheck';
type GateResult = {
  status: string;
  fingerprint: string;
  validated?: boolean;
};

const gates = {
  candidate_ready: ['oxfmt', 'formatted'],
  formatted: ['oxlint', 'linted'],
  linted: ['typecheck', 'validated'],
} as const;

export async function advanceReconciliationGate(
  journal: ReconciliationJournal,
  row: ReconciliationAttempt,
  run: (id: string, fingerprint: string, recipe: Gate) => Promise<GateResult>,
) {
  if (row.state !== 'candidate_ready' && row.state !== 'formatted' && row.state !== 'linted')
    return row;
  if (!row.candidate_id || !row.candidate_fingerprint)
    throw new Error('RECONCILIATION_CANDIDATE_MISSING');

  const [recipe, next] = gates[row.state];
  const result = await run(row.candidate_id, row.candidate_fingerprint, recipe);

  if (result.fingerprint !== row.candidate_fingerprint)
    throw new Error('RECONCILIATION_SNAPSHOT_CHANGED');
  if (result.status !== 'succeeded' || (recipe === 'typecheck' && result.validated !== true))
    throw new Error('RECONCILIATION_GATE_FAILED');

  return journal.advance(row, next);
}
