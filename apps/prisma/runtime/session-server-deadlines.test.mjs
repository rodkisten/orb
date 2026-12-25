import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { startSessionServer } from './session-server.mjs';
import { createSessionClient } from './session-client.mjs';

const params = {
  sessionId: '7c6a48cf-6e65-443b-9350-be5f7a8545a1',
  accountId: '100',
  sourceId: 'likes',
};

async function fixture(t, dispatch, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'prisma-deadline-'));

  const path = join(directory, 'sessions.sock');

  const server = await startSessionServer({
    path,
    dispatch,
    timeoutMs: 150,
    captureTimeoutMs: 1000,
    ...options,
  });

  t.after(async () => {
    await server.close();
    await rm(directory, {
      recursive: true,
      force: true,
    });
  });

  return {
    path,
    server,
    client: createSessionClient({
      path,
      timeoutMs: 150,
      captureTimeoutMs: 1200,
    }),
  };
}

test('capture survives the ordinary request deadline', async (t) => {
  const { client } = await fixture(t, async (request, { signal }) => {
    await sleep(350, undefined, { signal });

    return {
      operation: request.operation,
      code: 'OK',
    };
  });

  const result = await client.request('mosaico.capture.run', params);

  assert.equal(result.code, 'OK');
});

test('ordinary requests retain short deadlines', async (t) => {
  const { client } = await fixture(t, async (_request, { signal }) => {
    await sleep(1000, undefined, { signal });
    return {};
  });

  await assert.rejects(client.health());
});

test('capture server deadline aborts dispatch', async (t) => {
  let aborted;

  const observed = new Promise((resolve) => {
    aborted = resolve;
  });

  const { client } = await fixture(
    t,
    async (_request, { signal }) => {
      signal.addEventListener('abort', () => aborted(true), { once: true });

      await sleep(5000, undefined, { signal });
    },
    { captureTimeoutMs: 300 },
  );

  await assert.rejects(client.request('mosaico.capture.run', params));

  assert.equal(await observed, true);
});

test('client timeout propagates cancellation', async (t) => {
  let aborted;

  const observed = new Promise((resolve) => {
    aborted = resolve;
  });

  const { path } = await fixture(t, async (_request, { signal }) => {
    signal.addEventListener('abort', () => aborted(true), { once: true });

    await sleep(5000, undefined, { signal });
  });

  const client = createSessionClient({
    path,
    timeoutMs: 100,
    captureTimeoutMs: 250,
  });

  await assert.rejects(client.request('mosaico.capture.run', params));

  assert.equal(await observed, true);
});

test('server shutdown aborts cooperative dispatch', async (t) => {
  let started;

  const entered = new Promise((resolve) => {
    started = resolve;
  });

  const { client, server } = await fixture(t, async (_request, { signal }) => {
    started();
    await sleep(5000, undefined, { signal });
  });

  const pending = client.request('mosaico.capture.run', params).catch(() => null);

  await entered;
  await server.close();

  assert.equal(await pending, null);
});

test('invalid capture client deadline is rejected', () => {
  assert.throws(() =>
    createSessionClient({
      path: '/tmp/prisma.sock',
      captureTimeoutMs: 120001,
    }),
  );
});

test('capture deadline cannot be shorter than ordinary deadline', () => {
  assert.throws(() =>
    createSessionClient({
      path: '/tmp/prisma.sock',
      timeoutMs: 1000,
      captureTimeoutMs: 500,
    }),
  );
});
