import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMosaicoCaptureDomain } from './session-mosaico-capture-domain.mjs';

const params = {
  sessionId: '7c6a48cf-6e65-443b-9350-be5f7a8545a1',
  accountId: '100',
  sourceId: 'likes',
};
const settings = JSON.stringify({
  destinationId: 'channel:7',
  filters: {
    retweets: false,
    replies: false,
    quotes: true,
    media: 'video',
    minLikes: 0,
    minRetweets: 0,
  },
});

function fixture({
  account = '100',
  value = {
    code: 'OK',
    tweetIds: ['123', '234'],
    cursor: 'next',
    scanned: 2,
    until: 0,
  },
  filtersJson = settings,
  leaseUntil = Date.now() + 120000,
  abort = false,
} = {}) {
  const calls = [];
  const aborter = new AbortController();
  const claim = {
    code: 'OK',
    leaseToken: '7c6a48cf-6e65-443b-9350-be5f7a8545a2',
    lease_until: leaseUntil,
    filters_json: filtersJson,
    cursor: null,
  };
  const domain = createMosaicoCaptureDomain({
    daemon: {
      tabId: async () => 'tab1',
      run: async (_id, fn) => fn(null, aborter.signal),
    },
    registry: {
      page: async () => ({
        entries: [
          {
            key: 'GET:likesQuery',
            lastSeen: Date.now(),
            contract: {
              method: 'GET',
              operation: 'likesQuery',
              queryId: 'abc',
              endpoint: 'https://api.x.com/graphql/abc/likesQuery',
              variables: ['count', 'cursor', 'userId'],
              features: [],
            },
          },
        ],
        pageSize: 20,
        total: 1,
      }),
    },
    authorize: {
      capture: {
        claim: async () => {
          calls.push('claim');
          if (abort) aborter.abort();
          return claim;
        },
        page: async (payload) => {
          calls.push({ action: 'page', payload });
          return { code: 'OK', recorded: 2, newDeliveries: 1 };
        },
      },
    },
    fetchTargets: async () => [
      {
        id: 'tab1',
        type: 'page',
        url: 'https://x.com/i/bookmarks',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/tab1',
      },
    ],
    connect: async () => ({
      send: async (method, options) => {
        assert.equal(method, 'Runtime.evaluate');
        const expression = options.expression;
        const start = expression.indexOf(')({') + 2;
        const end = expression.indexOf(',(function parseCaptureTimeline', start);
        assert.ok(start > 1);
        assert.ok(end > start);
        const input = JSON.parse(expression.slice(start, end));
        calls.push(input.action);
        return {
          result: {
            value: input.action === 'identity' ? { code: 'OK', accountId: account } : value,
          },
        };
      },
      close() {
        calls.push('close');
      },
    }),
  });
  return { domain, calls };
}

test('claims only after identity and saves only sanitized IDs', async () => {
  const { domain, calls } = fixture();
  const result = await domain.run(params);
  assert.deepEqual(result, {
    code: 'OK',
    recorded: 2,
    newDeliveries: 1,
    scanned: 2,
    hasNextPage: true,
  });
  assert.deepEqual(calls.slice(0, 3), ['identity', 'claim', 'page']);
  assert.deepEqual(calls[3], {
    action: 'page',
    payload: {
      accountId: '100',
      sourceId: 'likes',
      leaseToken: '7c6a48cf-6e65-443b-9350-be5f7a8545a2',
      cursor: 'next',
      tweetIds: ['123', '234'],
    },
  });
});

test('rejects cross-account sessions before claiming', async () => {
  const { domain, calls } = fixture({ account: '101' });
  assert.equal((await domain.run(params)).code, 'ACCOUNT_MISMATCH');
  assert.deepEqual(calls, ['identity', 'close']);
});

test('invalid identities and unexpected fields do not touch CDP', async () => {
  const { domain, calls } = fixture();
  assert.equal((await domain.run({ ...params, sourceId: '../likes' })).code, 'INVALID_REQUEST');
  assert.equal((await domain.run({ ...params, browserScript: 'custom' })).code, 'INVALID_REQUEST');
  assert.deepEqual(calls, []);
});

test('failed page and disabled routing never create deliveries', async () => {
  for (const options of [
    { value: { code: 'RATE_LIMITED', until: Date.now() + 60000 } },
    { filtersJson: JSON.stringify({ destinationId: 'default', filters: {} }) },
    { abort: true },
  ]) {
    const { domain, calls } = fixture(options);
    const result = await domain.run(params);
    assert.notEqual(result.code, 'OK');
    assert.equal(
      calls.some((call) => call?.action === 'page'),
      false,
    );
  }
});

