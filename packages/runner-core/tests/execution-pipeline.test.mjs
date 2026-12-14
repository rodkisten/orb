import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openQueue } from '../src/queue.mjs';
import { createPipelinePlan } from '../src/execution-pipeline.mjs';
import { submitExecutionBatch } from '../src/execution-batch.mjs';

const repository = 'rodkisten/orb';
const sha = 'a'.repeat(40);
const operationId = 'pipeline-1';

function input(overrides = {}) {
  return {
    repository,
    sha,
    operationId,
    jobs: [
      { name: 'prepare', task: 'typecheck' },
      {
        name: 'lint',
        task: 'typecheck',
        dependsOn: ['prepare'],
      },
      {
        name: 'test',
        task: 'test',
        dependsOn: ['prepare'],
      },
      {
        name: 'verify',
        task: 'test',
        dependsOn: ['lint', 'test'],
      },
    ],
    ...overrides,
  };
}

function fixture(t, options) {
  const queue = openQueue(':memory:', [repository], options);
  t.after(() => queue.close());
  return queue;
}

function status(queue) {
  return queue.getPipeline(repository, operationId);
}

function idOf(pipeline, name) {
  return pipeline.jobs.find((job) => job.name === name).id;
}

function succeed(queue, id) {
  assert.equal(
    queue.finish(id, {
      status: 'succeeded',
      exitCode: 0,
    }),
    true,
  );
}

function fail(queue, id) {
  assert.equal(
    queue.finish(id, {
      status: 'failed',
      exitCode: 1,
    }),
    true,
  );
}

test('topological order respects dependencies', () => {
  const names = createPipelinePlan(input()).jobs.map((job) => job.name);

  assert.equal(names[0], 'prepare');
  assert.equal(names.at(-1), 'verify');
});

test('canonical ordering produces stable digest', () => {
  const original = input();

  const reordered = {
    ...original,
    jobs: [...original.jobs].reverse().map((job) => ({
      ...job,
      ...(job.dependsOn ? { dependsOn: [...job.dependsOn].reverse() } : {}),
    })),
  };

  assert.equal(createPipelinePlan(original).digest, createPipelinePlan(reordered).digest);
});

test('rejects dependency cycles', () => {
  assert.throws(
    () =>
      createPipelinePlan(
        input({
          jobs: [
            { name: 'a', task: 'test', dependsOn: ['b'] },
            { name: 'b', task: 'test', dependsOn: ['a'] },
          ],
        }),
      ),
    /Pipeline dependency cycle/,
  );
});

test('rejects self dependency', () => {
  assert.throws(
    () =>
      createPipelinePlan(
        input({
          jobs: [{ name: 'a', task: 'test', dependsOn: ['a'] }],
        }),
      ),
    /Invalid pipeline dependencies/,
  );
});

test('rejects missing dependency', () => {
  assert.throws(
    () =>
      createPipelinePlan(
        input({
          jobs: [{ name: 'a', task: 'test', dependsOn: ['missing'] }],
        }),
      ),
    /Invalid pipeline dependencies/,
  );
});

test('rejects duplicate dependencies', () => {
  assert.throws(
    () =>
      createPipelinePlan(
        input({
          jobs: [{ name: 'a', task: 'test', dependsOn: ['b', 'b'] }],
        }),
      ),
    /Invalid pipeline dependencies/,
  );
});

test('rejects arbitrary execution overrides', () => {
  assert.throws(
    () =>
      createPipelinePlan(
        input({
          jobs: [{ name: 'a', task: 'test', command: 'arbitrary' }],
        }),
      ),
    /Invalid batch input/,
  );
});

test('admits complete graph atomically', (t) => {
  const queue = fixture(t);
  const pipeline = queue.enqueuePipeline(input());

  assert.equal(pipeline.total, 4);
  assert.equal(pipeline.counts.queued, 4);
  assert.equal(queue.admissionStatus().queued, 4);
});

test('only dependency-ready jobs are claimable', (t) => {
  const queue = fixture(t);
  const pipeline = queue.enqueuePipeline(input());

  const prepare = queue.claim();

  assert.equal(prepare.id, idOf(pipeline, 'prepare'));
  assert.equal(queue.claim(), null);

  succeed(queue, prepare.id);

  const first = queue.claim();
  const second = queue.claim();

  assert.deepEqual(
    [first.id, second.id].sort(),
    [idOf(pipeline, 'lint'), idOf(pipeline, 'test')].sort(),
  );

  assert.equal(queue.claim(), null);

  succeed(queue, first.id);

  assert.equal(queue.claim(), null);

  succeed(queue, second.id);

  const verify = queue.claim();

  assert.equal(verify.id, idOf(pipeline, 'verify'));

  succeed(queue, verify.id);

  assert.equal(status(queue).state, 'succeeded');
  assert.equal(status(queue).completed, 4);
});

test('failed root prevents descendants executing', (t) => {
  const queue = fixture(t);

  queue.enqueuePipeline(input());
  fail(queue, queue.claim().id);

  assert.equal(queue.claim(), null);
  assert.equal(status(queue).state, 'failed');
  assert.equal(status(queue).counts.failed, 1);
  assert.equal(status(queue).counts.canceled, 3);
});

test('fail-fast preserves running jobs', (t) => {
  const queue = fixture(t);
  const pipeline = queue.enqueuePipeline(input());

  succeed(queue, queue.claim().id);

  const first = queue.claim();
  const second = queue.claim();

  fail(queue, first.id);

  assert.equal(queue.claim(), null);
  assert.equal(queue.get(second.id).state, 'running');
  assert.equal(status(queue).state, 'running');

  assert.equal(queue.get(idOf(pipeline, 'verify')).state, 'canceled');

  succeed(queue, second.id);

  assert.equal(status(queue).state, 'failed');
});

test('fail-fast cancels independent queued siblings', (t) => {
  const queue = fixture(t);

  queue.enqueuePipeline(
    input({
      jobs: [
        { name: 'a', task: 'test' },
        { name: 'b', task: 'test' },
        { name: 'c', task: 'test' },
      ],
    }),
  );

  fail(queue, queue.claim().id);

  assert.equal(queue.claim(), null);
  assert.equal(status(queue).counts.canceled, 2);
});

test('failFast false preserves independent branches', (t) => {
  const queue = fixture(t);

  queue.enqueuePipeline(
    input({
      failFast: false,
      jobs: [
        { name: 'a', task: 'test' },
        { name: 'b', task: 'test' },
      ],
    }),
  );

  fail(queue, queue.claim().id);

  const remaining = queue.claim();

  assert.ok(remaining);

  succeed(queue, remaining.id);

  assert.equal(status(queue).counts.succeeded, 1);
  assert.equal(status(queue).state, 'failed');
});

test('queued cancellation blocks descendants', (t) => {
  const queue = fixture(t);
  const pipeline = queue.enqueuePipeline(input());

  assert.equal(queue.cancelQueued(idOf(pipeline, 'prepare')), true);

  assert.equal(queue.claim(), null);
  assert.equal(status(queue).state, 'canceled');
});

test('replay preserves pipeline job identities', (t) => {
  const queue = fixture(t);

  const first = queue.enqueuePipeline(input());
  const second = queue.enqueuePipeline(input());

  assert.deepEqual(first, second);
  assert.equal(queue.admissionStatus().queued, 4);
});

test('rejects changes to persisted graph', (t) => {
  const queue = fixture(t);

  queue.enqueuePipeline(input());

  assert.throws(
    () =>
      queue.enqueuePipeline(
        input({
          failFast: false,
        }),
      ),
    { code: 'IDEMPOTENCY_CONFLICT' },
  );

  assert.equal(queue.admissionStatus().queued, 4);
});

test('rejects adding jobs to existing pipeline', (t) => {
  const queue = fixture(t);

  queue.enqueuePipeline(input());

  assert.throws(
    () =>
      queue.enqueuePipeline(
        input({
          jobs: [...input().jobs, { name: 'extra', task: 'test' }],
        }),
      ),
    { code: 'IDEMPOTENCY_CONFLICT' },
  );

  assert.equal(queue.admissionStatus().queued, 4);
});

test('storage failure rolls back complete graph', (t) => {
  let count = 0;

  const queue = fixture(t, {
    canEnqueue: () => ++count < 3,
  });

  assert.throws(() => queue.enqueuePipeline(input()), { code: 'RUNNER_STORAGE_MAINTENANCE' });

  assert.equal(status(queue), null);
  assert.equal(queue.admissionStatus().queued, 0);
});

test('invalid task rolls back pipeline metadata', (t) => {
  const queue = fixture(t);

  assert.throws(
    () =>
      queue.enqueuePipeline(
        input({
          jobs: [
            { name: 'a', task: 'test' },
            { name: 'z', task: 'invalid-task' },
          ],
        }),
      ),
    /Unsupported task/,
  );

  assert.equal(status(queue), null);
  assert.equal(queue.admissionStatus().queued, 0);
});

test('repository policy remains enforced', (t) => {
  const queue = fixture(t);

  assert.throws(() =>
    queue.enqueuePipeline(
      input({
        repository: 'foreign/repository',
      }),
    ),
  );

  assert.equal(queue.admissionStatus().queued, 0);
});

test('draining prevents new pipelines', (t) => {
  const queue = fixture(t);

  queue.setDraining(true);

  assert.throws(() => queue.enqueuePipeline(input()), { code: 'RUNNER_DRAINING' });

  assert.equal(status(queue), null);
});

test('existing pipeline remains replayable while draining', (t) => {
  const queue = fixture(t);

  const first = queue.enqueuePipeline(input());

  queue.setDraining(true);

  assert.deepEqual(queue.enqueuePipeline(input()), first);
});

test('standalone jobs remain claimable', (t) => {
  const queue = fixture(t);

  const id = queue.enqueue({
    repository,
    sha,
    task: 'test',
  });

  assert.equal(queue.claim().id, id);
});

test('pipeline survives database restart', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'orb-pipeline-'));

  const filename = join(directory, 'jobs.sqlite');
  const first = openQueue(filename, [repository]);

  const pipeline = first.enqueuePipeline(input());

  succeed(first, first.claim().id);

  first.close();

  const second = openQueue(filename, [repository]);

  t.after(() => {
    second.close();
    rmSync(directory, { recursive: true, force: true });
  });

  assert.equal(status(second).counts.succeeded, 1);

  assert.ok([idOf(pipeline, 'lint'), idOf(pipeline, 'test')].includes(second.claim().id));
});

test('separate connections cannot claim same job', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'orb-pipeline-concurrency-'));

  const filename = join(directory, 'jobs.sqlite');

  const first = openQueue(filename, [repository]);
  const second = openQueue(filename, [repository]);

  t.after(() => {
    first.close();
    second.close();
    rmSync(directory, { recursive: true, force: true });
  });

  first.enqueuePipeline(input());

  const prepare = first.claim();

  assert.equal(second.claim(), null);

  succeed(first, prepare.id);

  const a = first.claim();
  const b = second.claim();

  assert.notEqual(a.id, b.id);
  assert.equal(first.claim(), null);
});

test('batch and pipeline identities are isolated', (t) => {
  const queue = fixture(t);

  const request = input({
    jobs: [{ name: 'test', task: 'test' }],
  });

  const batch = submitExecutionBatch(queue, request);
  const pipeline = queue.enqueuePipeline(request);

  assert.notEqual(batch.jobs[0].id, pipeline.jobs[0].id);

  assert.equal(queue.admissionStatus().queued, 2);
});

test('dependency failure propagates without fail-fast', (t) => {
  const queue = fixture(t);

  queue.enqueuePipeline(
    input({
      failFast: false,
    }),
  );

  fail(queue, queue.claim().id);

  assert.equal(queue.claim(), null);
  assert.equal(status(queue).counts.canceled, 3);
});

test('rejects changed immutable SHA on replay', (t) => {
  const queue = fixture(t);

  queue.enqueuePipeline(input());

  assert.throws(
    () =>
      queue.enqueuePipeline(
        input({
          sha: 'b'.repeat(40),
        }),
      ),
    { code: 'IDEMPOTENCY_CONFLICT' },
  );
});
