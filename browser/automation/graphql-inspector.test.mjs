import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGraphQL, observeGraphQL, sanitize } from './graphql-inspector.mjs';

test('GET persisted query and feature flags', () => {
  const url = new URL('https://x.com/i/api/graphql/abc/FavoriteTweet');
  url.searchParams.set('features', JSON.stringify({ enabled: true }));
  const result = parseGraphQL({ url: url.href, method: 'GET' });
  assert.equal(result.operation, 'FavoriteTweet');
  assert.equal(result.queryId, 'abc');
  assert.equal(result.features.enabled, true);
});

test('redacts nested secrets', () => {
  assert.deepEqual(sanitize({ token: 'secret', nested: { email: 'private', enabled: true } }), {
    token: '[redacted]',
    nested: { email: '[redacted]', enabled: true },
  });
});

test('captures base64 response after loadingFinished', async () => {
  let listener;
  let calls = 0;
  const client = {
    subscribe(fn) {
      listener = fn;
      return () => {
        listener = null;
      };
    },
    async send(method) {
      assert.equal(method, 'Network.getResponseBody');
      calls++;
      return {
        body: Buffer.from(JSON.stringify({ data: { success: true } })).toString('base64'),
        base64Encoded: true,
      };
    },
  };
  const capture = observeGraphQL(client, { operations: ['FavoriteTweet'] });
  await listener('Network.requestWillBeSent', {
    requestId: '1',
    request: {
      url: 'https://x.com/i/api/graphql/abc/FavoriteTweet',
      method: 'POST',
      postData: '{}',
    },
  });
  await listener('Network.responseReceived', {
    requestId: '1',
    response: {
      status: 200,
      headers: { 'X-Rate-Limit-Remaining': '12', 'Set-Cookie': 'secret' },
    },
  });
  assert.equal(calls, 0);
  await listener('Network.loadingFinished', { requestId: '1' });
  const [entry] = capture.snapshot();
  assert.equal(entry.bodyState, 'captured');
  assert.equal(entry.body.data.success, true);
  assert.deepEqual(entry.rateLimits, { 'x-rate-limit-remaining': '12' });
  capture.close();
  assert.equal(listener, null);
});
