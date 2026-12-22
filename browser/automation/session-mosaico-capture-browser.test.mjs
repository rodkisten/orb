import assert from 'node:assert/strict';
import { test } from 'node:test';
import { xCapturePageOperation } from './session-mosaico-capture-browser.mjs';
import { parseCaptureTimeline } from './session-mosaico-capture-parser.mjs';

const contract = {
  method: 'GET',
  operation: 'likesQuery',
  queryId: 'observed',
};
const template = new URL('https://api.x.com/i/api/graphql/observed/likesQuery');
template.searchParams.set('variables', JSON.stringify({ userId: '100', count: 20, cursor: null }));

function globals({ account = '100', resources = [template.href] } = {}) {
  const previous = {
    location: globalThis.location,
    document: globalThis.document,
    performance: globalThis.performance,
    fetch: globalThis.fetch,
  };
  globalThis.location = { origin: 'https://x.com' };
  globalThis.document = { cookie: 'twid=u%3D' + account + '; ct0=test-csrf' };
  globalThis.performance = {
    getEntriesByType: () => resources.map((name) => ({ name })),
  };
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  };
}

function input() {
  return {
    action: 'page',
    accountId: '100',
    sourceId: 'likes',
    kind: 'likes',
    contract,
    cursor: null,
    filters: { retweets: false, media: 'all' },
    leaseUntil: Date.now() + 120000,
  };
}

test('native fetch stays on observed endpoint and returns only tweet IDs', async () => {
  const restore = globals();
  let count = 0;
  try {
    globalThis.fetch = async (url, options) => {
      count++;
      assert.equal(new URL(url).hostname, 'api.x.com');
      assert.equal(options.method, 'GET');
      assert.equal(options.credentials, 'include');
      assert.equal(options.headers.authorization, 'Bearer test');
      assert.equal(JSON.parse(new URL(url).searchParams.get('variables')).cursor, null);
      return {
        status: 200,
        ok: true,
        headers: new Headers(),
        json: async () => ({
          data: {
            user_result_by_rest_id: {
              result: {
                favorites_by_time_timeline_v2: {
                  timeline: {
                    instructions: [
                      {
                        entries: [
                          {
                            content: {
                              itemContent: {
                                tweet_results: {
                                  result: { rest_id: '123', legacy: {} },
                                },
                              },
                            },
                          },
                        ],
                      },
                    ],
                  },
                },
              },
            },
          },
        }),
      };
    };
    const received = await xCapturePageOperation(input(), parseCaptureTimeline, async () => 'test');
    assert.deepEqual(received, {
      code: 'OK',
      tweetIds: ['123'],
      cursor: null,
      scanned: 1,
      until: 0,
    });
    assert.equal(count, 1);
    assert.equal(JSON.stringify(received).includes('test-csrf'), false);
  } finally {
    restore();
  }
});

test('cross-account and missing observed GraphQL template fail closed', async () => {
  for (const scenario of [
    { account: '101', code: 'ACCOUNT_MISMATCH' },
    { resources: [], code: 'TEMPLATE_UNAVAILABLE' },
  ]) {
    const restore = globals(scenario);
    let requests = 0;
    try {
      globalThis.fetch = async () => {
        requests++;
        throw new Error('unexpected');
      };
      const result = await xCapturePageOperation(input(), parseCaptureTimeline, async () => 'test');
      assert.equal(result.code, scenario.code);
      assert.equal(requests, 0);
    } finally {
      restore();
    }
  }
});

