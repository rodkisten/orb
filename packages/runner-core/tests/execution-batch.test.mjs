import assert from 'node:assert/strict';
import test from 'node:test';

import { openQueue } from '../src/queue.mjs';

import { createBatchInputs, submitExecutionBatch } from '../src/execution-batch.mjs';

const repository = 'rodkisten/orb';
const sha = 'a'.repeat(40);

function input(overrides = {}) {
  return {
    repository,
    sha,
    operationId: 'batch-1',
    jobs: [
      { name: 'types', task: 'typecheck' },
      { name: 'tests', task: 'test' },
    ],
    ...overrides,
  };
}

function fixture(t, options) {
  const queue = openQueue(':memory:', [repository], options);

  t.after(() => queue.close());

  return queue;
}

test('generates stable execution identities', () => {
  assert.deepEqual(createBatchInputs(input()), createBatchInputs(input()));
});

test('different operations use different keys', () => {
  const first = createBatchInputs(input());

  const second = createBatchInputs(
    input({
      operationId: 'batch-2',
    }),
  );

  assert.notEqual(first[0].input.idempotencyKey, second[0].input.idempotencyKey);
});

test('rejects mutable refs', () => {
  assert.throws(() => createBatchInputs(input({ sha: 'main' })), /Invalid batch input/);
});

test('rejects empty batches', () => {
  assert.throws(() => createBatchInputs(input({ jobs: [] })), /Invalid batch input/);
});

test('rejects oversized batches', () => {
  assert.throws(
    () =>
      createBatchInputs(
        input({
          jobs: Array.from({ length: 33 }, (_, i) => ({
            name: `job-${i}`,
            task: 'test',
          })),
        }),
      ),
    /Invalid batch input/,
  );
});

test('rejects duplicate job names', () => {
  assert.throws(
    () =>
      createBatchInputs(
        input({
          jobs: [
            { name: 'test', task: 'test' },
            { name: 'test', task: 'typecheck' },
          ],
        }),
      ),
    /Invalid batch job/,
  );
});

test('rejects execution policy overrides', () => {
  assert.throws(
    () =>
      createBatchInputs(
        input({
          jobs: [
            {
              name: 'test',
              task: 'test',
              shell: 'sh',
            },
          ],
        }),
      ),
    /Invalid batch input/,
  );
});

test('rejects repository overrides inside jobs', () => {
  assert.throws(
    () =>
      createBatchInputs(
        input({
          jobs: [
            {
              name: 'test',
              task: 'test',
              repository: 'foreign/repository',
            },
          ],
        }),
      ),
    /Invalid batch input/,
  );
});

test('enqueues all jobs in one transaction', (t) => {
  const queue = fixture(t);

  const result = submitExecutionBatch(queue, input());

  assert.equal(result.jobs.length, 2);
  assert.equal(queue.admissionStatus().queued, 2);

  for (const job of result.jobs) {
    const stored = queue.get(job.id);

    assert.equal(stored.repository, repository);
    assert.equal(stored.sha, sha);
    assert.equal(stored.state, 'queued');
  }
});

test('batch replay returns existing job identities', (t) => {
  const queue = fixture(t);

  const first = submitExecutionBatch(queue, input());
  const second = submitExecutionBatch(queue, input());

  assert.deepEqual(first, second);
  assert.equal(queue.admissionStatus().queued, 2);
});

test('invalid task prevents all new admissions', (t) => {
  const queue = fixture(t);

  assert.throws(
    () =>
      submitExecutionBatch(
        queue,
        input({
          jobs: [
            { name: 'valid', task: 'test' },
            { name: 'invalid', task: 'unknown-task' },
          ],
        }),
      ),
    /Unsupported task/,
  );

  assert.equal(queue.admissionStatus().queued, 0);
});

test('repository policy applies to entire batch', (t) => {
  const queue = fixture(t);

  assert.throws(() =>
    submitExecutionBatch(
      queue,
      input({
        repository: 'foreign/repository',
      }),
    ),
  );

  assert.equal(queue.admissionStatus().queued, 0);
});

test('draining prevents new batch admission', (t) => {
  const queue = fixture(t);

  queue.setDraining(true);

  assert.throws(() => submitExecutionBatch(queue, input()), { code: 'RUNNER_DRAINING' });

  assert.equal(queue.admissionStatus().queued, 0);
});

test('existing batches remain replayable while draining', (t) => {
  const queue = fixture(t);

  const first = submitExecutionBatch(queue, input());

  queue.setDraining(true);

  assert.deepEqual(submitExecutionBatch(queue, input()), first);
});

test('storage gate failure rolls back earlier inserts', (t) => {
  let admissions = 0;

  const queue = fixture(t, {
    canEnqueue: () => ++admissions === 1,
  });

  assert.throws(() => submitExecutionBatch(queue, input()), { code: 'RUNNER_STORAGE_MAINTENANCE' });

  assert.equal(queue.admissionStatus().queued, 0);
});

test('idempotency conflict rolls back preceding new jobs', (t) => {
  const queue = fixture(t);

  submitExecutionBatch(queue, input());

  assert.throws(
    () =>
      submitExecutionBatch(
        queue,
        input({
          jobs: [
            { name: 'new-job', task: 'test' },
            { name: 'types', task: 'test' },
          ],
        }),
      ),
    { code: 'IDEMPOTENCY_CONFLICT' },
  );

  assert.equal(queue.admissionStatus().queued, 2);
});

test('batch jobs use the existing worker claim mechanism', (t) => {
  const queue = fixture(t);

  const result = submitExecutionBatch(queue, input());

  const claimed = [queue.claim(), queue.claim()];

  assert.deepEqual(claimed.map((job) => job.id).sort(), result.jobs.map((job) => job.id).sort());

  assert.equal(queue.claim(), null);
});

test('single job enqueue remains compatible', (t) => {
  const queue = fixture(t);

  const id = queue.enqueue({
    repository,
    sha,
    task: 'test',
  });

  assert.equal(queue.get(id).state, 'queued');
});
