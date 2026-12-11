import test from 'node:test';
import assert from 'node:assert/strict';
import { openQueue } from '../src/queue.mjs';
import { createWorker } from '../src/worker.mjs';

const allowedRepositories = ['rodkisten/orb'];
const input = {
  repository: 'rodkisten/orb',
  sha: 'a'.repeat(40),
  task: 'test',
};

test('worker completes jobs and prevents overlapping ticks', async () => {
  const queue = openQueue(':memory:', allowedRepositories);
  try {
    const id = queue.enqueue(input);
    const worker = createWorker({
      queue,
      images: {},
      allowedRepositories,
      execute: async () => ({ status: 'succeeded' }),
    });
    const first = worker.tick();
    assert.equal(await worker.tick(), false);
    assert.equal(await first, true);
    assert.equal(queue.get(id).state, 'succeeded');
  } finally {
    queue.close();
  }
});

test('interrupted jobs are failed rather than replayed', () => {
  const queue = openQueue(':memory:', allowedRepositories);
  try {
    const id = queue.enqueue(input);
    queue.claim();
    queue.setDraining(true);
    assert.equal(queue.recoverInterrupted(), 1);
    assert.equal(queue.get(id).state, 'failed');
    assert.equal(queue.claim(), null);
  } finally {
    queue.close();
  }
});

test('worker emits lifecycle stages to logs', async () => {
  const events = [];
  const queue = {
    claim: () => ({
      id: 'job-1',
      created_at: 1000,
      started_at: 1250,
      repository: 'rodkisten/orb',
      sha: 'a'.repeat(40),
      task: 'test',
    }),
    finish: () => true,
  };
  const worker = createWorker({
    queue,
    images: { resolve: () => 'orb@sha256:' + 'b'.repeat(64) },
    logs: {
      append(_id, _stream, chunk) {
        events.push(chunk.toString('utf8'));
      },
    },
    allowedRepositories: ['rodkisten/orb'],
    ensureImage: async () => {},
    execute: async (_input, options) => {
      await options.resolvePreparedImage('rodkisten/orb', 'a'.repeat(40));
      return { status: 'succeeded' };
    },
  });
  await worker.tick();
  const joined = events.join('');
  assert.match(joined, /resolving_image/);
  assert.match(joined, /"queueDurationMs":250/);
  assert.match(joined, /image_ready/);
  assert.match(joined, /execution_finished/);
});
