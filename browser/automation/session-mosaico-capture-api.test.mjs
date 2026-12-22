import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMosaicoCaptureClient } from './session-mosaico-capture-api.mjs';

const lease = '7c6a48cf-6e65-443b-9350-be5f7a8545a2';
const identity = { accountId: '100', sourceId: 'list:42' };

test('client targets only fixed Mosaico API routes and redacts credentials', async () => {
  const urls = [];
  const client = createMosaicoCaptureClient({
    origin: 'https://dev.mosaico.migos.club',
    token: 'd'.repeat(40),
    fetchImpl: async (url, options) => {
      urls.push(url);
      assert.equal(options.method, 'POST');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer ' + 'd'.repeat(40));
      if (url.endsWith('/claim'))
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              leaseToken: lease,
              lease_until: Date.now() + 120000,
              filters_json: '{}',
              cursor: null,
            }),
        };
      assert.deepEqual(JSON.parse(options.body), {
        leaseToken: lease,
        cursor: 'page-2',
        tweetIds: ['123'],
      });
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ recorded: 1, newDeliveries: 1 }),
      };
    },
  });

  assert.equal((await client.claim(identity)).code, 'OK');
  assert.deepEqual(
    await client.page({
      ...identity,
      leaseToken: lease,
      cursor: 'page-2',
      tweetIds: ['123'],
    }),
    { code: 'OK', recorded: 1, newDeliveries: 1 },
  );
  assert.deepEqual(urls, [
    'https://dev.mosaico.migos.club/v1/captures/100/sources/list%3A42/claim',
    'https://dev.mosaico.migos.club/v1/captures/100/sources/list%3A42/pages',
  ]);
});

test('invalid source or payload never makes a request', async () => {
  let requests = 0;
  const client = createMosaicoCaptureClient({
    origin: 'https://dev.mosaico.migos.club',
    token: 'd'.repeat(40),
    fetchImpl: async () => {
      requests++;
      throw new Error('unexpected request');
    },
  });
  await assert.rejects(
    () => client.claim({ ...identity, sourceId: '../../relay' }),
    /INVALID_REQUEST/,
  );
  await assert.rejects(
    () =>
      client.page({
        ...identity,
        leaseToken: lease,
        cursor: null,
        tweetIds: ['not-a-tweet'],
      }),
    /INVALID_REQUEST/,
  );
  assert.equal(requests, 0);
});

test('409 responses return retryable sanitized status', async () => {
  const client = createMosaicoCaptureClient({
    origin: 'https://dev.mosaico.migos.club',
    token: 'd'.repeat(40),
    fetchImpl: async () => ({ status: 409, ok: false }),
  });
  assert.deepEqual(await client.claim(identity), { code: 'NOT_DUE' });
  assert.deepEqual(
    await client.page({
      ...identity,
      leaseToken: lease,
      cursor: null,
      tweetIds: [],
    }),
    { code: 'LEASE_LOST' },
  );
});

