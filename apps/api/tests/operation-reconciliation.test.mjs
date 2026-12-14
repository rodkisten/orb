import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

import { OperationJournal } from '../src/mcp/operation-journal.ts';
import { OperationCoordinator } from '../src/mcp/operation-coordinator.ts';
import { OperationReconciler } from '../src/mcp/operation-reconciliation.ts';

const migration = readFileSync(
  new URL('../migrations/0013_development_operations.sql', import.meta.url),
  'utf8',
);

const repository = 'rodkisten/orb';
const id = 'reconcile-test';

function fixture(t) {
  const db = new DatabaseSync(':memory:');
  db.exec(migration);

  t.after(() => db.close());

  const adapter = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            async first() {
              return db.prepare(sql).get(...args) ?? null;
            },
            async all() {
              return {
                results: db.prepare(sql).all(...args),
              };
            },
            async run() {
              const result = db.prepare(sql).run(...args);
              return {
                meta: { changes: Number(result.changes) },
              };
            },
          };
        },
      };
    },
  };

  return new OperationJournal(adapter);
}

async function interrupted(journal) {
  const { row } = await journal.claim(
    {
      repository,
      id,
      kind: 'runner.test',
      input: { sha: 'a'.repeat(40) },
    },
    1000,
  );

  const lease = await journal.acquire(row, 1000, 1000);
  assert.ok(lease);

  const active = await journal.require(repository, id);

  assert.equal(await journal.checkpoint(active, lease, { providerJobId: 'job-1' }, [], 1100), true);

  const checkpointed = await journal.require(repository, id);

  assert.equal(await journal.recoverExpired(checkpointed, 2100), true);

  return journal.require(repository, id);
}

function proof(row, overrides = {}) {
  return {
    repository: row.repository,
    operationId: row.id,
    fence: row.fence,
    state: 'succeeded',
    evidence: [
      {
        providerJobId: 'job-1',
        exitCode: 0,
      },
    ],
    ...overrides,
  };
}

test('expired operation remains blocked without a provider', async (t) => {
  const journal = fixture(t);
  await interrupted(journal);

  const reconciler = new OperationReconciler(journal, new Map());

  const result = await reconciler.reconcile(repository, id);

  assert.equal(result.status, 'blocked');
  assert.equal(result.retryable, false);
});

test('authoritative success reconciles the original attempt', async (t) => {
  const journal = fixture(t);
  const row = await interrupted(journal);

  const reconciler = new OperationReconciler(
    journal,
    new Map([
      [
        'runner.test',
        async (context) => {
          assert.equal(context.fence, row.fence);
          assert.equal(context.checkpoint.providerJobId, 'job-1');
          return proof(row);
        },
      ],
    ]),
  );

  const result = await reconciler.reconcile(repository, id);

  assert.equal(result.status, 'succeeded');
  assert.equal(result.evidence.length, 1);

  const persisted = await journal.require(repository, id);

  assert.equal(persisted.attempt, 1);
  assert.equal(persisted.outcome_confirmed, 1);
  assert.equal(persisted.lease_token, null);
});

test('provider failure never confirms an outcome', async (t) => {
  const journal = fixture(t);
  await interrupted(journal);

  const reconciler = new OperationReconciler(
    journal,
    new Map([
      [
        'runner.test',
        async () => {
          throw new Error('transport unavailable');
        },
      ],
    ]),
  );

  const result = await reconciler.reconcile(repository, id);

  assert.equal(result.status, 'blocked');
  assert.equal(result.retryable, false);
});

test('missing evidence leaves the operation blocked', async (t) => {
  const journal = fixture(t);
  await interrupted(journal);

  const reconciler = new OperationReconciler(journal, new Map([['runner.test', async () => null]]));

  assert.equal((await reconciler.reconcile(repository, id)).status, 'blocked');
});

test('rejects evidence for another operation', async (t) => {
  const journal = fixture(t);
  const row = await interrupted(journal);

  await assert.rejects(
    journal.reconcile(
      row,
      proof(row, {
        operationId: 'foreign-operation',
      }),
    ),
    /EVIDENCE_MISMATCH/,
  );
});

test('rejects evidence from another repository', async (t) => {
  const journal = fixture(t);
  const row = await interrupted(journal);

  await assert.rejects(
    journal.reconcile(
      row,
      proof(row, {
        repository: 'foreign/repository',
      }),
    ),
    /EVIDENCE_MISMATCH/,
  );
});

test('rejects stale fencing evidence', async (t) => {
  const journal = fixture(t);
  const row = await interrupted(journal);

  await assert.rejects(
    journal.reconcile(
      row,
      proof(row, {
        fence: row.fence - 1,
      }),
    ),
    /EVIDENCE_MISMATCH/,
  );
});

test('rejects empty evidence', async (t) => {
  const journal = fixture(t);
  const row = await interrupted(journal);

  await assert.rejects(
    journal.reconcile(
      row,
      proof(row, {
        evidence: [],
      }),
    ),
    /EVIDENCE_REQUIRED/,
  );
});

test('concurrent reconciliation has one winner', async (t) => {
  const journal = fixture(t);
  const row = await interrupted(journal);

  const results = await Promise.all([
    journal.reconcile(row, proof(row)),
    journal.reconcile(row, proof(row)),
  ]);

  assert.equal(results.filter(Boolean).length, 1);
});

test('confirmed failure permits explicitly authorized retry', async (t) => {
  const journal = fixture(t);
  const row = await interrupted(journal);

  assert.equal(
    await journal.reconcile(
      row,
      proof(row, {
        state: 'failed',
        error: { code: 'PROCESS_FAILURE' },
        retryable: true,
        evidence: [{ providerJobId: 'job-1', exitCode: 1 }],
      }),
    ),
    true,
  );

  const failed = await journal.require(repository, id);

  assert.equal(await journal.requeue(failed, 'retry'), true);

  const queued = await journal.require(repository, id);

  assert.equal(queued.state, 'queued');
  assert.equal(queued.attempt, 1);
});

test('reconciliation persists lifecycle events', async (t) => {
  const journal = fixture(t);
  const row = await interrupted(journal);

  await journal.reconcile(row, proof(row));

  const result = await journal.events(repository, id);

  assert.equal(result.events.at(-1).state, 'succeeded');
});

test('real coordinator persists success in SQLite', async (t) => {
  const journal = fixture(t);

  const coordinator = new OperationCoordinator(
    journal,
    new Map([
      [
        'runner.test',
        async (context) => {
          await context.checkpoint({ stage: 'verified' });

          return {
            state: 'succeeded',
            evidence: [{ kind: 'test', exitCode: 0 }],
          };
        },
      ],
    ]),
  );

  await coordinator.start({
    repository,
    id,
    kind: 'runner.test',
    input: {},
  });

  const result = await coordinator.advance(repository, id);

  assert.equal(result.status, 'succeeded');
  assert.equal(result.data.checkpoint.stage, 'verified');

  const persisted = await journal.require(repository, id);

  assert.equal(persisted.state, 'succeeded');
  assert.equal(persisted.attempt, 1);
});

test('history pagination does not duplicate operation identities', async (t) => {
  const journal = fixture(t);

  for (const operationId of ['a', 'b', 'c', 'd']) {
    await journal.claim({
      repository,
      id: operationId,
      kind: 'runner.test',
      input: {},
    });
  }

  await journal.claim({
    repository: 'foreign/repository',
    id: 'foreign',
    kind: 'runner.test',
    input: {},
  });

  const first = await journal.history(repository, '', 2);
  const second = await journal.history(repository, first.nextCursor, 2);

  assert.deepEqual(
    [...first.rows, ...second.rows].map((row) => row.id),
    ['a', 'b', 'c', 'd'],
  );

  assert.equal(second.nextCursor, null);
});
