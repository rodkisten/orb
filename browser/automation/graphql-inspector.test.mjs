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
  assert.equal(result.endpoint, 'https://x.com/i/api/graphql/abc/FavoriteTweet');
});

test('preflight, unsupported methods, and credentials are excluded', () => {
  const url = 'https://x.com/i/api/graphql/abc/FavoriteTweet';
  for (const method of ['OPTIONS', 'HEAD', 'PUT', 'DELETE']) {
    assert.equal(parseGraphQL({ url, method }), null);
  }
  assert.equal(
    parseGraphQL({
      url: 'https://user:secret@x.com/graphql',
      method: 'POST',
      postData: '{"operationName":"Example"}',
    }),
    null,
  );
});

test('POST contracts preserve safe fields without recording private URLs', () => {
  const request = {
    url: 'https://example.org/api/graphql?token=secret#private',
    method: 'POST',
    postData: JSON.stringify({
      operationName: 'Example',
      variables: { id: 'private', count: 20 },
      features: { enabled: true },
      fieldToggles: { includeMore: false },
    }),
  };
  const contract = parseGraphQL(request);
  assert.equal(contract.endpoint, 'https://example.org/api/graphql');
  assert.equal(contract.operation, 'Example');
  assert.deepEqual(contract.variables, { id: '[redacted]', count: 20 });
  assert.deepEqual(contract.features, { enabled: true });
  assert.deepEqual(contract.fieldToggles, { includeMore: false });
  assert.equal(
    parseGraphQL({
      ...request,
      url: 'https://example.org/private-identifier/graphql',
    }).endpoint,
    null,
  );
  assert.equal(JSON.stringify(contract).includes('secret'), false);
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
  for (const [requestId, method, operation] of [
    ['preflight', 'OPTIONS', 'FavoriteTweet'],
    ['filtered', 'GET', 'HomeTimeline'],
  ]) {
    await listener('Network.requestWillBeSent', {
      requestId,
      request: { url: 'https://x.com/i/api/graphql/abc/' + operation, method },
    });
    await listener('Network.loadingFinished', { requestId });
  }
  assert.equal(calls, 0);
  assert.deepEqual(capture.snapshot(), []);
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
  assert.equal(capture.snapshot().length, 1);
  assert.equal(entry.endpoint, 'https://x.com/i/api/graphql/abc/FavoriteTweet');
  assert.equal(entry.bodyState, 'captured');
  assert.equal(entry.body.data.success, true);
  assert.deepEqual(entry.rateLimits, { 'x-rate-limit-remaining': '12' });
  capture.close();
  assert.equal(listener, null);
});

test('classifies timeline body failures without exposing private errors', async () => {
  for (const [stage, send] of [
    ['cdp', async () => { throw new Error('private response details'); }],
    ['decode', async () => ({ body: null })],
    ['json', async () => ({ body: 'private invalid JSON' })],
  ]) {
    let listener;
    const capture = observeGraphQL({
      subscribe(fn) {
        listener = fn;
        return () => {};
      },
      send,
    }, { operations: ['ListTimeline'] });
    await listener('Network.requestWillBeSent', {
      requestId: 'timeline',
      request: {
        url: 'https://api.x.com/graphql/abc/ListTimeline',
        method: 'GET',
      },
    });
    await listener('Network.loadingFinished', { requestId: 'timeline' });
    const [entry] = capture.snapshot();
    assert.equal(entry.bodyState, 'unavailable');
    assert.equal(entry.bodyFailureStage, stage);
    assert.equal(JSON.stringify(entry).includes('private'), false);
    capture.close();
  }
});
