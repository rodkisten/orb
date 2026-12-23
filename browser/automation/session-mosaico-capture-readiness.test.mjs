import assert from 'node:assert/strict';
import { test } from 'node:test';

import { waitForCaptureReadiness } from './session-mosaico-capture-readiness.mjs';

const pending = {
  identityVerified: true,
  routeVerified: false,
  blocked: false,
  rateLimited: false,
};

const ready = {
  ...pending,
  routeVerified: true,
};

function fixture(states, options = {}) {
  let time = 1000;
  let calls = 0;

  const controller = new AbortController();

  return {
    calls: () => calls,
    controller,

    run: () =>
      waitForCaptureReadiness({
        adapter: {
          async inspect() {
            const state = states[Math.min(calls++, states.length - 1)];

            if (state instanceof Error) {
              throw state;
            }

            return state;
          },
        },

        signal: controller.signal,
        timeoutMs: 1000,
        intervalMs: 100,
        now: () => time,

        async pause(ms) {
          time += ms;

          if (options.abortDuringPause) {
            controller.abort();
          }
        },

        ...options,
      }),
  };
}

test('immediately ready', async () => {
  const f = fixture([ready]);
  const result = await f.run();

  assert.equal(result.ready, true);
  assert.equal(result.attempts, 1);
});

test('waits for delayed hydration', async () => {
  const f = fixture([pending, pending, ready]);

  const result = await f.run();

  assert.equal(result.ready, true);
  assert.equal(result.attempts, 3);
  assert.equal(result.elapsedMs, 200);
});

test('unconfirmed route is bounded', async () => {
  const f = fixture([pending]);
  const result = await f.run();

  assert.equal(result.ready, false);
  assert.equal(result.reason, 'ROUTE_UNCONFIRMED');

  assert.equal(result.elapsedMs, 1000);
  assert.equal(result.attempts, 10);
});

test('identity failure stops immediately', async () => {
  const f = fixture([
    {
      ...pending,
      identityVerified: false,
    },
    ready,
  ]);

  const result = await f.run();

  assert.equal(result.reason, 'ACCOUNT_UNCONFIRMED');

  assert.equal(f.calls(), 1);
});

test('identity change during hydration stops', async () => {
  const f = fixture([
    pending,
    {
      ...ready,
      identityVerified: false,
    },
    ready,
  ]);

  assert.equal((await f.run()).reason, 'ACCOUNT_UNCONFIRMED');

  assert.equal(f.calls(), 2);
});

test('rate limit stops immediately', async () => {
  const f = fixture([
    {
      ...pending,
      rateLimited: true,
    },
    ready,
  ]);

  assert.equal((await f.run()).reason, 'RATE_LIMITED');

  assert.equal(f.calls(), 1);
});

test('upstream block stops immediately', async () => {
  const f = fixture([
    {
      ...pending,
      blocked: true,
    },
    ready,
  ]);

  assert.equal((await f.run()).reason, 'UPSTREAM_BLOCKED');

  assert.equal(f.calls(), 1);
});

test('cancellation before inspection', async () => {
  const f = fixture([ready]);

  f.controller.abort();

  assert.equal((await f.run()).reason, 'ABORTED');

  assert.equal(f.calls(), 0);
});

test('cancellation during readiness wait', async () => {
  const f = fixture([pending, ready], { abortDuringPause: true });

  assert.equal((await f.run()).reason, 'ABORTED');

  assert.equal(f.calls(), 1);
});

test('shared deadline limits readiness', async () => {
  const f = fixture([pending], { deadline: 1250 });

  const result = await f.run();

  assert.equal(result.reason, 'TIME_LIMIT');
  assert.equal(result.elapsedMs, 250);
});

test('transport failure is sanitized', async () => {
  const f = fixture([new Error('private transport detail')]);

  const result = await f.run();

  assert.equal(result.reason, 'TRANSPORT_UNAVAILABLE');

  assert.equal(JSON.stringify(result).includes('private'), false);
});

test('invalid configuration is rejected', async () => {
  const f = fixture([ready], { timeoutMs: 60000 });

  await assert.rejects(f.run(), /INVALID_READINESS_CONFIG/);
});
