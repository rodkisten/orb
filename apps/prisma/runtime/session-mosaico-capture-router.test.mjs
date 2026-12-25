import test from 'node:test';
import assert from 'node:assert/strict';

import { createCaptureRouter } from './session-mosaico-capture-router.mjs';

const job = {
  accountId: '123',
  sourceId: 'likes',
};

function success(overrides = {}) {
  return {
    reason: 'OK',
    eligible: true,
    complete: false,
    matched: [{ id: '456' }],
    checkpoint: { version: 1 },
    ...overrides,
  };
}

function unavailable(reason) {
  return {
    reason,
    eligible: false,
    complete: false,
    matched: [],
  };
}

function forbiddenProvider() {
  return {
    async run() {
      assert.fail('Provider must not be called');
    },
  };
}

test('DOM works without authorized provider', async () => {
  const router = createCaptureRouter({
    dom: {
      run: async () => success(),
    },
  });

  const result = await router.run(job);

  assert.equal(result.strategy, 'dom');
  assert.equal(result.eligible, true);
  assert.equal(result.checkpointAdvance, false);
});

test('authorized provider has priority', async () => {
  const router = createCaptureRouter({
    authorized: {
      run: async () => success(),
    },
    dom: forbiddenProvider(),
  });

  const result = await router.run(job);

  assert.equal(result.strategy, 'authorized');
  assert.equal(result.attempts.length, 1);
});

for (const reason of [
  'CONTRACT_UNAVAILABLE',
  'CONTRACT_DRIFT',
  'PROVIDER_UNAVAILABLE',
  'UNSUPPORTED_SOURCE',
]) {
  test(`safe fallback: ${reason}`, async () => {
    const router = createCaptureRouter({
      authorized: {
        run: async () => unavailable(reason),
      },
      dom: {
        run: async () => success(),
      },
    });

    const result = await router.run(job);

    assert.equal(result.strategy, 'dom');
    assert.equal(result.attempts.length, 2);
    assert.equal(result.eligible, true);
  });
}

for (const reason of [
  'RATE_LIMITED',
  'UPSTREAM_BLOCKED',
  'AUTHORIZATION_FAILED',
  'FORBIDDEN',
  'ACCOUNT_UNCONFIRMED',
  'ROUTE_UNCONFIRMED',
  'LEASE_LOST',
  'ABORTED',
]) {
  test(`never fallback: ${reason}`, async () => {
    const router = createCaptureRouter({
      authorized: {
        run: async () => unavailable(reason),
      },
      dom: forbiddenProvider(),
    });

    const result = await router.run(job);

    assert.equal(result.reason, reason);
    assert.equal(result.eligible, false);
    assert.equal(result.matched.length, 0);
    assert.equal(result.checkpointAdvance, false);
  });
}

test('provider exception fails closed', async () => {
  const router = createCaptureRouter({
    authorized: {
      async run() {
        throw new Error('private details');
      },
    },
    dom: forbiddenProvider(),
  });

  const result = await router.run(job);

  assert.equal(result.reason, 'TRANSPORT_UNAVAILABLE');

  assert.equal(JSON.stringify(result).includes('private details'), false);
});

test('DOM cannot claim complete exhaustion', async () => {
  const router = createCaptureRouter({
    dom: {
      run: async () => success({ complete: true }),
    },
  });

  const result = await router.run(job);

  assert.equal(result.complete, false);
  assert.equal(result.checkpointAdvance, false);
});

test('authorized complete result can advance', async () => {
  const router = createCaptureRouter({
    authorized: {
      run: async () => success({ complete: true }),
    },
    dom: forbiddenProvider(),
  });

  const result = await router.run(job);

  assert.equal(result.complete, true);
  assert.equal(result.checkpointAdvance, true);
});

test('partial authorized result cannot advance', async () => {
  const router = createCaptureRouter({
    authorized: {
      run: async () => success(),
    },
    dom: forbiddenProvider(),
  });

  const result = await router.run(job);

  assert.equal(result.checkpointAdvance, false);
});

test('invalid source is rejected', async () => {
  const router = createCaptureRouter({
    dom: forbiddenProvider(),
  });

  await assert.rejects(
    router.run({
      ...job,
      sourceId: 'list:invalid',
    }),
    /INVALID_CAPTURE_JOB/,
  );
});

test('invalid account is rejected', async () => {
  const router = createCaptureRouter({
    dom: forbiddenProvider(),
  });

  await assert.rejects(
    router.run({
      ...job,
      accountId: 123,
    }),
    /INVALID_CAPTURE_JOB/,
  );
});

test('expired lease prevents execution', async () => {
  const router = createCaptureRouter({
    now: () => 10000,
    dom: forbiddenProvider(),
  });

  const result = await router.run({
    ...job,
    leaseUntil: 12000,
  });

  assert.equal(result.reason, 'LEASE_LOST');
});

test('lease expiry discards provider result', async () => {
  let time = 10000;

  const router = createCaptureRouter({
    now: () => time,
    dom: {
      async run() {
        time = 20000;
        return success();
      },
    },
  });

  const result = await router.run({
    ...job,
    leaseUntil: 22000,
  });

  assert.equal(result.reason, 'LEASE_LOST');
  assert.equal(result.matched.length, 0);
});

test('cancellation prevents execution', async () => {
  const router = createCaptureRouter({
    dom: forbiddenProvider(),
  });

  const controller = new AbortController();

  controller.abort();

  const result = await router.run({
    ...job,
    signal: controller.signal,
  });

  assert.equal(result.reason, 'ABORTED');
});

test('invalid provider result fails closed', async () => {
  const router = createCaptureRouter({
    dom: {
      run: async () => ({
        eligible: true,
      }),
    },
  });

  const result = await router.run(job);

  assert.equal(result.reason, 'INVALID_PROVIDER_RESULT');

  assert.equal(result.eligible, false);
});

test('fallback cannot discard partial results', async () => {
  const router = createCaptureRouter({
    authorized: {
      run: async () =>
        success({
          reason: 'CONTRACT_DRIFT',
        }),
    },
    dom: forbiddenProvider(),
  });

  const result = await router.run(job);

  assert.equal(result.eligible, false);
  assert.equal(result.matched.length, 0);
});

test('bookmarks and list sources are supported', async () => {
  const router = createCaptureRouter({
    dom: {
      run: async () => success(),
    },
  });

  for (const sourceId of ['bookmarks', 'list:123456']) {
    const result = await router.run({
      ...job,
      sourceId,
    });

    assert.equal(result.eligible, true);
  }
});
