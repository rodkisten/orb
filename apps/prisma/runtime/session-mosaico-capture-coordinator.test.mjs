import test from 'node:test';
import assert from 'node:assert/strict';

import { createCaptureCoordinator } from './session-mosaico-capture-coordinator.mjs';

const job = {
  sessionId: '00000000-0000-4000-8000-000000000001',
  accountId: '123',
  sourceId: 'likes',
};

const leaseToken = '00000000-0000-4000-8000-000000000002';

function fixture(options = {}) {
  const calls = [];
  let time = 10000;
  let identityCalls = 0;

  const claim = {
    code: 'OK',
    leaseToken,
    lease_until: 130000,
    cursor: 'previous-cursor',
    filters_json: JSON.stringify({
      destinationId: 'channel-1',
      filters: {
        retweets: true,
        replies: true,
        quotes: true,
        media: 'video',
        minLikes: 100,
        minRetweets: 0,
      },
    }),
    ...options.claim,
  };

  const coordinator = createCaptureCoordinator({
    now: () => time,

    async verifyIdentity() {
      identityCalls++;
      calls.push(['identity']);

      return options.identity
        ? options.identity(identityCalls)
        : {
            verified: true,
            accountId: job.accountId,
          };
    },

    capture: {
      supportsAuthorIdentity: options.supportsAuthorIdentity === true,

      async claim(input) {
        calls.push(['claim', input]);
        return claim;
      },

      async page(input) {
        calls.push(['page', input]);

        return {
          code: 'OK',
          recorded: (input.tweets ?? input.tweetIds).length,
          newDeliveries: (input.tweets ?? input.tweetIds).length,
          ...options.saved,
        };
      },
    },

    router: {
      async run(input) {
        calls.push(['router', input]);

        if (options.run) {
          return options.run(input, {
            setTime(value) {
              time = value;
            },
          });
        }

        return {
          strategy: 'dom',
          reason: 'SCROLL_LIMIT',
          eligible: true,
          complete: false,
          matched: [{ id: '456' }, { id: '456' }, { id: '789' }],
          checkpointAdvance: false,
          ...options.result,
        };
      },
    },
  });

  return {
    coordinator,
    calls,
    count(name) {
      return calls.filter(([key]) => key === name).length;
    },
    payload(name) {
      return calls.find(([key]) => key === name)?.[1];
    },
  };
}

test('single lease and atomic save', async () => {
  const f = fixture();

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'OK');
  assert.equal(f.count('claim'), 1);
  assert.equal(f.count('page'), 1);
  assert.equal(f.count('identity'), 2);

  assert.deepEqual(
    f.calls.map(([name]) => name),
    ['identity', 'claim', 'router', 'identity', 'page'],
  );

  assert.deepEqual(f.payload('page').tweetIds, ['456', '789']);
});

test('DOM preserves previous cursor', async () => {
  const f = fixture();

  const result = await f.coordinator.run(job);

  assert.equal(f.payload('page').cursor, 'previous-cursor');

  assert.equal(result.checkpointAdvanced, false);
  assert.equal(result.complete, false);
});

test('authorized checkpoint advances', async () => {
  const f = fixture({
    result: {
      strategy: 'authorized',
      complete: true,
      checkpointAdvance: true,
      checkpoint: { cursor: 'next-cursor' },
    },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'OK');
  assert.equal(result.checkpointAdvanced, true);

  assert.equal(f.payload('page').cursor, 'next-cursor');
});

test('authorized exhaustion resets cursor', async () => {
  const f = fixture({
    result: {
      strategy: 'authorized',
      complete: true,
      checkpointAdvance: true,
      checkpoint: { cursor: null },
    },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'OK');
  assert.equal(result.hasNextPage, false);
  assert.equal(f.payload('page').cursor, null);
});

test('partial authorized capture preserves cursor', async () => {
  const f = fixture({
    result: {
      strategy: 'authorized',
      complete: false,
      checkpointAdvance: true,
      checkpoint: { cursor: 'unverified' },
    },
  });

  await f.coordinator.run(job);

  assert.equal(f.payload('page').cursor, 'previous-cursor');
});

test('invalid checkpoint never persists', async () => {
  const f = fixture({
    result: {
      strategy: 'authorized',
      complete: true,
      checkpointAdvance: true,
      checkpoint: {},
    },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'INVALID_PROVIDER_RESULT');

  assert.equal(f.count('page'), 0);
});

test('filters originate from claimed settings', async () => {
  const f = fixture();

  await f.coordinator.run({
    ...job,
    filters: { media: 'all' },
  });

  assert.equal(f.payload('router').filters.media, 'video');

  assert.equal(f.payload('router').filters.minLikes, 100);
});

test('lease token is not forwarded to providers', async () => {
  const f = fixture();

  await f.coordinator.run(job);

  assert.equal(Object.hasOwn(f.payload('router'), 'leaseToken'), false);
});

test('wrong account never claims', async () => {
  const f = fixture({
    identity: () => ({
      verified: true,
      accountId: '999',
    }),
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'ACCOUNT_UNCONFIRMED');
  assert.equal(f.count('claim'), 0);
});

test('identity change never persists', async () => {
  const f = fixture({
    identity: (count) => ({
      verified: true,
      accountId: count === 1 ? '123' : '999',
    }),
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'ACCOUNT_UNCONFIRMED');
  assert.equal(f.count('page'), 0);
});

test('not due never calls provider', async () => {
  const f = fixture({
    claim: { code: 'NOT_DUE' },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'NOT_DUE');
  assert.equal(f.count('router'), 0);
});

test('expired lease prevents provider', async () => {
  const f = fixture({
    claim: { lease_until: 12000 },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'LEASE_LOST');
  assert.equal(f.count('router'), 0);
});

test('expired lease discards capture', async () => {
  const f = fixture({
    run: async (_input, clock) => {
      clock.setTime(129000);

      return {
        strategy: 'dom',
        eligible: true,
        matched: [{ id: '456' }],
      };
    },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'LEASE_LOST');
  assert.equal(f.count('page'), 0);
});

test('rate limited provider never persists', async () => {
  const f = fixture({
    result: {
      reason: 'RATE_LIMITED',
      eligible: false,
    },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'RATE_LIMITED');
  assert.equal(f.count('page'), 0);
});

test('invalid post IDs never persist', async () => {
  const f = fixture({
    result: {
      matched: [{ id: 'invalid' }],
    },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'INVALID_PROVIDER_RESULT');

  assert.equal(f.count('page'), 0);
});

test('numeric IDs are not coerced', async () => {
  const f = fixture({
    result: {
      matched: [{ id: 456 }],
    },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'INVALID_PROVIDER_RESULT');

  assert.equal(f.count('page'), 0);
});

test('oversized capture never persists', async () => {
  const f = fixture({
    result: {
      matched: Array.from({ length: 201 }, (_, index) => ({
        id: String(index + 1),
      })),
    },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'INVALID_PROVIDER_RESULT');

  assert.equal(f.count('page'), 0);
});

test('invalid settings fail closed', async () => {
  const f = fixture({
    claim: {
      filters_json: '{}',
    },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'INVALID_SETTINGS');
  assert.equal(f.count('router'), 0);
});

test('cancellation prevents claim', async () => {
  const f = fixture();
  const controller = new AbortController();

  controller.abort();

  const result = await f.coordinator.run(job, {
    signal: controller.signal,
  });

  assert.equal(result.code, 'ABORTED');
  assert.equal(f.count('claim'), 0);
});

test('duplicate concurrent source is rejected', async () => {
  const f = fixture();

  const first = f.coordinator.run(job);
  const second = await f.coordinator.run(job);

  assert.equal(second.code, 'CAPTURE_BUSY');
  assert.equal((await first).code, 'OK');
  assert.equal(f.count('claim'), 1);
});

test('source lock is released after completion', async () => {
  const f = fixture();

  assert.equal((await f.coordinator.run(job)).code, 'OK');

  assert.equal((await f.coordinator.run(job)).code, 'OK');

  assert.equal(f.count('claim'), 2);
});

test('persistence lease conflict is propagated', async () => {
  const f = fixture({
    saved: { code: 'LEASE_LOST' },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'LEASE_LOST');
  assert.equal(f.count('page'), 1);
});

test('invalid job never touches dependencies', async () => {
  const f = fixture();

  const result = await f.coordinator.run({
    ...job,
    sourceId: 'unknown',
  });

  assert.equal(result.code, 'INVALID_REQUEST');
  assert.equal(f.calls.length, 0);
});

test('private exception details are sanitized', async () => {
  const f = fixture({
    run: async () => {
      throw new Error('private-details');
    },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'TRANSPORT_UNAVAILABLE');

  assert.equal(JSON.stringify(result).includes('private-details'), false);
});

test('explicit author conflict survives duplicate persistence', async () => {
  const f = fixture({
    supportsAuthorIdentity: true,
    result: {
      matched: [
        { id: '123', authorId: '456' },
        { id: '123', authorConflict: true },
        { id: '123', authorId: '456' },
        { id: '789', authorId: '999' },
      ],
    },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'OK');
  assert.equal(f.count('page'), 1);
  assert.equal(f.count('identity'), 2);

  const page = f.payload('page');

  assert.deepEqual(page.tweets, [{ tweetId: '123' }, { tweetId: '789', authorId: '999' }]);

  assert.equal(Object.hasOwn(page, 'tweetIds'), false);
});

test('legacy persistence never forwards author evidence', async () => {
  const f = fixture({
    result: {
      matched: [
        { id: '123', authorId: '456' },
        { id: '123', authorConflict: true },
        { id: '789', authorId: '999' },
      ],
    },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'OK');
  assert.equal(f.count('page'), 1);

  const page = f.payload('page');

  assert.deepEqual(page.tweetIds, ['123', '789']);
  assert.equal(Object.hasOwn(page, 'tweets'), false);
});

test('conflicting numeric authors are omitted from enriched persistence', async () => {
  const f = fixture({
    supportsAuthorIdentity: true,
    result: {
      matched: [
        { id: '123', authorId: '456' },
        { id: '123', authorId: '999' },
        { id: '789', authorId: '456' },
      ],
    },
  });

  const result = await f.coordinator.run(job);

  assert.equal(result.code, 'OK');
  assert.equal(f.count('page'), 1);

  assert.deepEqual(f.payload('page').tweets, [
    { tweetId: '123' },
    { tweetId: '789', authorId: '456' },
  ]);
});
