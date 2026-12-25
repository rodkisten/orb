import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCaptureCoordinator } from './session-mosaico-capture-coordinator.mjs';

import { createMosaicoCaptureClient } from './session-mosaico-capture-api.mjs';

const now = 1800000000000;

const job = {
  sessionId: '7c6a48cf-6e65-443b-9350-be5f7a8545a1',
  accountId: '100',
  sourceId: 'likes',
};

const leaseToken = '7c6a48cf-6e65-443b-9350-be5f7a8545a2';

function fixture(options = {}) {
  const calls = [];

  const claim = {
    code: 'OK',
    leaseToken,
    lease_until: now + 120000,
    cursor: 'previous',
    filters_json: JSON.stringify({
      destinationId: 'channel:7',
      filters: {
        retweets: true,
        replies: true,
        quotes: true,
        media: 'all',
        minLikes: 0,
        minRetweets: 0,
      },
    }),
    ...options.claim,
  };

  const coordinator = createCaptureCoordinator({
    now: () => now,
    verifyIdentity: async () => ({
      verified: true,
      accountId: job.accountId,
    }),
    capture: {
      async claim() {
        calls.push(['claim']);
        return claim;
      },
      async release(input) {
        calls.push(['release', input]);

        if (options.releaseError) {
          throw new Error('network failure');
        }

        return { code: 'OK' };
      },
      async page(input) {
        calls.push(['page', input]);

        if (options.pageError) {
          throw new Error('network failure');
        }

        return {
          code: 'OK',
          recorded: 1,
          newDeliveries: 1,
        };
      },
    },
    router: {
      async run() {
        return (
          options.result ?? {
            eligible: true,
            strategy: 'dom',
            matched: [{ id: '123' }],
            scanned: 1,
          }
        );
      },
    },
  });

  return {
    calls,
    run: () => coordinator.run(job),
  };
}

for (const reason of [
  'ABORTED',
  'RATE_LIMITED',
  'TIME_LIMIT',
  'ROUTE_UNCONFIRMED',
  'UPSTREAM_BLOCKED',
  'TRANSPORT_UNAVAILABLE',
]) {
  test(`releases lease after ${reason}`, async () => {
    const { run, calls } = fixture({
      result: { eligible: false, reason },
    });

    assert.equal((await run()).code, reason);

    assert.deepEqual(calls, [
      ['claim'],
      [
        'release',
        {
          accountId: '100',
          sourceId: 'likes',
          leaseToken,
          reason,
        },
      ],
    ]);
  });
}

test('preserves provider rate limit reset', async () => {
  const until = now + 3600000;

  const { run, calls } = fixture({
    result: {
      eligible: false,
      reason: 'RATE_LIMITED',
      until,
    },
  });

  await run();

  assert.equal(calls[1][1].until, until);
});

test('success does not release twice', async () => {
  const { run, calls } = fixture();

  assert.equal((await run()).code, 'OK');

  assert.deepEqual(
    calls.map((call) => call[0]),
    ['claim', 'page'],
  );

  assert.equal(calls[1][1].cursor, 'previous');
});

test('uncertain persistence is not released', async () => {
  const { run, calls } = fixture({
    pageError: true,
  });

  assert.deepEqual(await run(), {
    code: 'PERSISTENCE_UNCERTAIN',
  });

  assert.deepEqual(
    calls.map((call) => call[0]),
    ['claim', 'page'],
  );
});

test('expired lease is not released', async () => {
  const { run, calls } = fixture({
    claim: { lease_until: now - 1 },
  });

  assert.equal((await run()).code, 'LEASE_LOST');

  assert.deepEqual(calls, [['claim']]);
});

test('cleanup failure preserves original result', async () => {
  const { run } = fixture({
    releaseError: true,
    result: {
      eligible: false,
      reason: 'TIME_LIMIT',
    },
  });

  assert.equal((await run()).code, 'TIME_LIMIT');
  assert.equal((await run()).code, 'TIME_LIMIT');
});

test('release client sends only required fields', async () => {
  const calls = [];

  const client = createMosaicoCaptureClient({
    origin: 'https://dev.mosaico.migos.club',
    token: 'test-token-'.repeat(4),
    fetchImpl: async (url, init) => {
      calls.push({
        url,
        body: JSON.parse(init.body),
      });

      return Response.json({
        released: true,
        nextRunAt: now + 900000,
      });
    },
  });

  const result = await client.release({
    ...job,
    leaseToken,
    reason: 'RATE_LIMITED',
    until: now + 900000,
  });

  assert.equal(result.code, 'OK');

  assert.deepEqual(calls, [
    {
      url: 'https://dev.mosaico.migos.club/v1/captures/100/sources/likes/release',
      body: {
        leaseToken,
        reason: 'RATE_LIMITED',
        until: now + 900000,
      },
    },
  ]);
});

test('release client rejects unsupported reasons', async () => {
  const client = createMosaicoCaptureClient({
    origin: 'https://dev.mosaico.migos.club',
    token: 'test-token-'.repeat(4),
    fetchImpl: async () => {
      assert.fail('unexpected HTTP request');
    },
  });

  await assert.rejects(
    client.release({
      ...job,
      leaseToken,
      reason: 'UNKNOWN',
    }),
    /INVALID_REQUEST/,
  );
});
