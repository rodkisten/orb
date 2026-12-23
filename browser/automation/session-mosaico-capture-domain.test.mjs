import assert from 'node:assert/strict';
import { test } from 'node:test';

import { captureSourceUrl, createMosaicoCaptureDomain } from './session-mosaico-capture-domain.mjs';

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
  finalAccount = account,
  readinessAccount = account,
  readinessStates = [],
  readinessDelayMs = 0,
  reason = 'SCROLL_LIMIT',
  eligible = true,
  abort = false,
  filtersJson = settings,
  cursor = 'previous',
  leaseUntil = Date.now() + 120000,
} = {}) {
  const calls = [];
  const controller = new AbortController();
  let identities = 0;
  let inspections = 0;
  let inspecting = false;

  const domain = createMosaicoCaptureDomain({
    daemon: {
      tabId: async () => 'tab1',
      run: async (_id, fn) =>
        fn(
          {
            goto: async (url) => {
              calls.push(['navigate', url]);
            },
          },
          controller.signal,
        ),
    },

    registry: {},

    authorize: {
      capture: {
        claim: async () => {
          calls.push('claim');

          if (abort) {
            controller.abort();
          }

          return {
            code: 'OK',
            leaseToken: '7c6a48cf-6e65-443b-9350-be5f7a8545a2',
            lease_until: leaseUntil,
            filters_json: filtersJson,
            cursor,
          };
        },

        release: async (payload) => {
          calls.push(['release', payload]);

          return {
            code: 'OK',
            released: true,
            nextRunAt: Date.now() + 60000,
          };
        },

        page: async (payload) => {
          calls.push(['save', payload]);

          return {
            code: 'OK',
            recorded: payload.tweetIds.length,
            newDeliveries: 1,
          };
        },
      },
    },

    fetchTargets: async () => [
      {
        id: 'tab1',
        type: 'page',
        url: 'https://x.com/home',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/tab1',
      },
    ],

    connect: async () => ({
      async send(method) {
        if (method === 'Network.enable') {
          calls.push('network');
          return {};
        }

        assert.equal(method, 'Runtime.evaluate');

        identities++;
        calls.push('identity');

        return {
          result: {
            value: {
              code: 'OK',
              accountId: identities === 1 ? account : inspecting ? readinessAccount : finalAccount,
            },
          },
        };
      },

      close() {
        calls.push('close');
      },
    }),

    createAdapter: ({ verifyIdentity }) => ({
      async inspect(context) {
        context.signal?.throwIfAborted();

        const index = inspections++;

        calls.push(['inspect', index]);

        if (readinessDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, readinessDelayMs));
        }

        const state = readinessStates[Math.min(index, readinessStates.length - 1)] ?? {};

        inspecting = true;

        try {
          const identityVerified = await verifyIdentity(context);

          return {
            blocked: false,
            rateLimited: false,
            routeVerified: true,
            ...state,
            identityVerified,
          };
        } finally {
          inspecting = false;
        }
      },

      close() {
        calls.push('adapter-close');
      },
    }),

    createExecutor: () => ({
      async run(input) {
        calls.push(['execute', input.filters, input.budget]);

        return {
          reason,
          eligible,
          complete: false,
          matched: eligible ? [{ id: '123' }, { id: '234' }, { id: '123' }] : [],
          scanned: 3,
        };
      },
    }),
  });

  return { domain, calls };
}

test('navigates and persists through coordinator', async () => {
  const { domain, calls } = fixture();

  const result = await domain.run(params);

  assert.equal(result.code, 'OK');
  assert.equal(result.strategy, 'dom');
  assert.equal(result.recorded, 2);
  assert.equal(result.complete, false);
  assert.equal(result.checkpointAdvanced, false);

  assert.deepEqual(calls.slice(0, 4), [
    'identity',
    'claim',
    'network',
    ['navigate', 'https://x.com/i/history/likes'],
  ]);

  const saved = calls.find((call) => call?.[0] === 'save');

  assert.deepEqual(saved[1].tweetIds, ['123', '234']);

  assert.equal(saved[1].cursor, 'previous');
  assert.equal(calls.filter((x) => x === 'identity').length, 3);
  assert.equal(calls.at(-1), 'close');
});

test('wrong account never claims or navigates', async () => {
  const { domain, calls } = fixture({
    account: '101',
  });

  assert.equal((await domain.run(params)).code, 'ACCOUNT_UNCONFIRMED');

  assert.deepEqual(calls, ['identity', 'close']);
});

test('identity change never persists', async () => {
  const { domain, calls } = fixture({
    finalAccount: '101',
  });

  assert.equal((await domain.run(params)).code, 'ACCOUNT_UNCONFIRMED');

  assert.equal(
    calls.some((x) => x?.[0] === 'save'),
    false,
  );
});

for (const reason of ['RATE_LIMITED', 'UPSTREAM_BLOCKED', 'ROUTE_UNCONFIRMED', 'TIME_LIMIT']) {
  test(reason + ' never persists', async () => {
    const { domain, calls } = fixture({
      reason,
      eligible: false,
    });

    assert.equal((await domain.run(params)).code, reason);

    assert.equal(
      calls.some((x) => x?.[0] === 'save'),
      false,
    );
  });
}

test('invalid settings never navigate', async () => {
  const { domain, calls } = fixture({
    filtersJson: '{}',
  });

  assert.equal((await domain.run(params)).code, 'INVALID_SETTINGS');

  assert.equal(
    calls.some((x) => x?.[0] === 'navigate'),
    false,
  );
});

test('cancellation never persists', async () => {
  const { domain, calls } = fixture({
    abort: true,
  });

  assert.equal((await domain.run(params)).code, 'ABORTED');

  assert.equal(
    calls.some((x) => x?.[0] === 'save'),
    false,
  );
});

test('expired lease never navigates', async () => {
  const { domain, calls } = fixture({
    leaseUntil: Date.now() + 1000,
  });

  assert.equal((await domain.run(params)).code, 'LEASE_LOST');

  assert.equal(
    calls.some((x) => x?.[0] === 'navigate'),
    false,
  );
});

test('invalid parameters never access browser', async () => {
  const { domain, calls } = fixture();

  for (const input of [
    { ...params, sourceId: '../likes' },
    { ...params, accountId: 100 },
    { ...params, script: 'custom' },
  ]) {
    assert.equal((await domain.run(input)).code, 'INVALID_REQUEST');
  }

  assert.deepEqual(calls, []);
});

test('navigation targets are fixed and validated', () => {
  assert.equal(captureSourceUrl('bookmarks'), 'https://x.com/i/bookmarks');

  assert.equal(captureSourceUrl('list:123'), 'https://x.com/i/lists/123');

  assert.throws(() => captureSourceUrl('https://example.com'));
});

test('readiness waits before creating capture execution', async () => {
  const { domain, calls } = fixture({
    readinessStates: [{ routeVerified: false }, { routeVerified: true }],
  });

  const result = await domain.run(params);

  assert.equal(result.code, 'OK');

  const inspections = calls.filter((call) => call?.[0] === 'inspect');

  assert.equal(inspections.length, 2);

  const execution = calls.findIndex((call) => call?.[0] === 'execute');

  const lastInspection = calls.findIndex((call) => call?.[0] === 'inspect' && call[1] === 1);

  assert.ok(execution > lastInspection);
  assert.ok(calls.some((call) => call?.[0] === 'save'));
});

test('readiness account mismatch prevents execution', async () => {
  const { domain, calls } = fixture({
    readinessAccount: '101',
  });

  const result = await domain.run(params);

  assert.equal(result.code, 'ACCOUNT_UNCONFIRMED');

  assert.equal(
    calls.some((call) => call?.[0] === 'execute'),
    false,
  );

  assert.equal(
    calls.some((call) => call?.[0] === 'save'),
    false,
  );

  assert.equal(calls.filter((call) => call?.[0] === 'release').length, 1);
});

for (const [state, expected] of [
  [{ rateLimited: true }, 'RATE_LIMITED'],
  [{ blocked: true }, 'UPSTREAM_BLOCKED'],
]) {
  test('readiness stops immediately on ' + expected, async () => {
    const { domain, calls } = fixture({
      readinessStates: [state],
    });

    const result = await domain.run(params);

    assert.equal(result.code, expected);

    assert.equal(calls.filter((call) => call?.[0] === 'inspect').length, 1);

    assert.equal(
      calls.some((call) => call?.[0] === 'execute'),
      false,
    );

    assert.equal(
      calls.some((call) => call?.[0] === 'save'),
      false,
    );

    assert.equal(calls.filter((call) => call?.[0] === 'release').length, 1);
  });
}

test('readiness recalculates remaining capture budget', async () => {
  const leaseUntil = Date.now() + 40000;

  const { domain, calls } = fixture({
    leaseUntil,
    readinessDelayMs: 200,
    readinessStates: [{ routeVerified: false }, { routeVerified: true }],
  });

  const result = await domain.run(params);

  assert.equal(result.code, 'OK');

  const execution = calls.find((call) => call?.[0] === 'execute');

  assert.ok(execution);

  const budget = execution[2];

  assert.ok(budget.maxDurationMs > 0);

  assert.ok(budget.maxDurationMs <= 19500, 'Readiness elapsed time must reduce capture budget');

  assert.ok(budget.maxDurationMs <= 45000);
});

test('successful readiness does not release a saved lease twice', async () => {
  const { domain, calls } = fixture();

  assert.equal((await domain.run(params)).code, 'OK');

  assert.equal(calls.filter((call) => call?.[0] === 'save').length, 1);

  assert.equal(calls.filter((call) => call?.[0] === 'release').length, 0);
});
