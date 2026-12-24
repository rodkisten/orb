import test from 'node:test';
import assert from 'node:assert/strict';

import { createCdpCaptureAdapter, verifyCaptureRoute } from './session-mosaico-capture-adapter.mjs';

function state(pathname, selectedTab = '') {
  return {
    allowedOrigin: true,
    ready: true,
    pathname,
    selectedTab,
    blocked: false,
    scrollTop: 0,
    viewportWidth: 1440,
    viewportHeight: 1000,
  };
}

test('personal likes route is recognized', () => {
  assert.equal(verifyCaptureRoute(state('/i/history/likes'), 'likes'), true);
});

test('history is not automatically bookmarks', () => {
  assert.equal(verifyCaptureRoute(state('/i/history'), 'bookmarks'), false);
});

test('explicit bookmarks tab is recognized', () => {
  assert.equal(verifyCaptureRoute(state('/i/history', 'Salvos'), 'bookmarks'), true);
});

test('profile likes require matching profile', () => {
  assert.equal(verifyCaptureRoute(state('/other/likes'), 'likes', '/owner'), false);

  assert.equal(verifyCaptureRoute(state('/owner/likes'), 'likes', '/owner'), true);
});

test('list identity must match exactly', () => {
  assert.equal(verifyCaptureRoute(state('/i/lists/123'), 'list:123'), true);

  assert.equal(verifyCaptureRoute(state('/i/lists/456'), 'list:123'), false);
});

test('foreign origin is rejected', () => {
  assert.equal(
    verifyCaptureRoute(
      {
        ...state('/i/history/likes'),
        allowedOrigin: false,
      },
      'likes',
    ),
    false,
  );
});

function fixture(identity = true) {
  let listener;
  let scrollTop = 0;
  let unsubscribed = false;

  const calls = [];

  const cdp = {
    subscribe(callback) {
      listener = callback;

      return () => {
        unsubscribed = true;
      };
    },

    async send(method, params) {
      calls.push(method);

      if (method === 'Input.dispatchMouseEvent') {
        scrollTop += params.deltaY;

        return {};
      }

      const expression = params.expression;

      const value = expression.includes('function collectDomSnapshot')
        ? {
            rows: [{ id: '123', video: true }],
          }
        : {
            ...state('/i/history/likes'),
            scrollTop,
          };

      return {
        result: { value },
      };
    },
  };

  const adapter = createCdpCaptureAdapter({
    cdp,
    sourceId: 'likes',
    verifyIdentity: async () => identity,
    settleMs: 0,
  });

  return {
    adapter,
    calls,
    emit: (status) =>
      listener('Network.responseReceived', {
        response: {
          url: 'https://x.com/home',
          status,
        },
      }),
    unsubscribed: () => unsubscribed,
  };
}

test('reads verified snapshot', async () => {
  const { adapter } = fixture();

  const result = await adapter.snapshot();

  assert.equal(result.rows[0].id, '123');

  adapter.close();
});

test('scroll reports actual movement', async () => {
  const { adapter } = fixture();

  const result = await adapter.scroll({
    distance: 1200,
  });

  assert.equal(result.moved, true);
  assert.equal(result.after, 1200);

  adapter.close();
});

test('unverified identity cannot collect', async () => {
  const { adapter } = fixture(false);

  await assert.rejects(adapter.snapshot(), /CAPTURE_UNCONFIRMED/);

  adapter.close();
});

test('rate limit prevents further scrolling', async () => {
  const { adapter, emit, calls } = fixture();

  emit(429);

  const inspected = await adapter.inspect();

  assert.equal(inspected.rateLimited, true);

  await assert.rejects(adapter.scroll({ distance: 1200 }), /CAPTURE_UNCONFIRMED/);

  assert.equal(calls.includes('Input.dispatchMouseEvent'), false);

  adapter.close();
});

test('authorization failure blocks capture', async () => {
  const { adapter, emit } = fixture();

  emit(403);

  assert.equal((await adapter.inspect()).blocked, true);

  adapter.close();
});

test('expired deadline prevents CDP commands', async () => {
  const { adapter, calls } = fixture();

  await assert.rejects(
    adapter.inspect({
      deadline: Date.now() - 1,
    }),
    /TIME_LIMIT/,
  );

  assert.equal(calls.length, 0);

  adapter.close();
});

test('cancellation prevents CDP commands', async () => {
  const { adapter, calls } = fixture();

  const controller = new AbortController();

  controller.abort();

  await assert.rejects(
    adapter.inspect({
      signal: controller.signal,
    }),
  );

  assert.equal(calls.length, 0);

  adapter.close();
});

test('close removes event subscription', async () => {
  const { adapter, unsubscribed } = fixture();

  adapter.close();

  assert.equal(unsubscribed(), true);

  await assert.rejects(adapter.inspect(), /ADAPTER_CLOSED/);
});
