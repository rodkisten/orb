import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';

import { setTimeout as sleep } from 'node:timers/promises';

import { createWorkerSupervisor } from './worker-supervisor.mjs';

class FakeWorker extends EventEmitter {
  messages = [];
  terminated = false;

  postMessage(message) {
    this.messages.push(message);
  }

  async terminate() {
    this.terminated = true;
    this.emit('exit', 1);
    return 1;
  }
}

async function until(predicate) {
  const deadline = Date.now() + 2000;

  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error('Condition timed out');
    }

    await sleep(5);
  }
}

function setup(t, overrides = {}) {
  const workers = [];
  const failures = [];
  const messages = [];

  const supervisor = createWorkerSupervisor({
    url: new URL(import.meta.url),
    workerData: {},
    baseDelayMs: 5,
    maxDelayMs: 20,
    stableMs: 50,

    createWorker() {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },

    onMessage(message) {
      messages.push(message);
    },

    onFailure(reason) {
      failures.push(reason);
    },

    ...overrides,
  });

  t.after(() => supervisor.close());

  supervisor.start();

  return {
    supervisor,
    workers,
    failures,
    messages,
  };
}

test('worker transitions to running after ready', (t) => {
  const { supervisor, workers } = setup(t);

  assert.equal(supervisor.health().state, 'starting');

  workers[0].emit('message', {
    type: 'ready',
  });

  assert.equal(supervisor.health().state, 'running');
});

test('worker crash triggers automatic recovery', async (t) => {
  const { supervisor, workers, failures } = setup(t);

  workers[0].emit('error', new Error('synthetic'));

  await until(() => workers.length === 2);

  assert.equal(workers[0].terminated, true);
  assert.equal(failures.length, 1);
  assert.equal(supervisor.health().restarts, 1);
  assert.equal(supervisor.health().generation, 2);
});

test('stale worker messages are ignored', async (t) => {
  const { supervisor, workers, messages } = setup(t);

  supervisor.restart();

  await until(() => workers.length === 2);

  workers[0].emit('message', {
    id: 42,
    result: 'stale',
  });

  assert.equal(messages.length, 0);
});

test('supervisor never replays old writes', async (t) => {
  const { supervisor, workers } = setup(t);

  supervisor.post({
    operation: 'observe',
    id: 1,
  });

  supervisor.restart();

  await until(() => workers.length === 2);

  assert.equal(workers[0].messages.length, 1);
  assert.equal(workers[1].messages.length, 0);
});

test('restart budget prevents crash loops', async (t) => {
  const { supervisor, workers } = setup(t, {
    maxRestarts: 1,
  });

  supervisor.restart();

  await until(() => workers.length === 2);

  supervisor.restart();

  await until(() => supervisor.health().state === 'exhausted');

  assert.equal(workers.length, 2);
});

test('stable worker resets consecutive failure budget', async (t) => {
  const { supervisor, workers } = setup(t);

  supervisor.restart();

  await until(() => workers.length === 2);

  workers[1].emit('message', {
    type: 'ready',
  });

  await until(() => supervisor.health().consecutiveFailures === 0);

  assert.equal(supervisor.health().crashes, 1);
});

test('closing during backoff cancels recovery', async (t) => {
  const { supervisor, workers } = setup(t, {
    baseDelayMs: 100,
    maxDelayMs: 100,
  });

  supervisor.restart();
  await supervisor.close();
  await sleep(120);

  assert.equal(workers.length, 1);
  assert.equal(supervisor.health().state, 'closed');
});

test('invalid restart configuration is rejected', () => {
  assert.throws(() =>
    createWorkerSupervisor({
      maxRestarts: -1,
    }),
  );
});
