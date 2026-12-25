import test from 'node:test';
import assert from 'node:assert/strict';
import { observeGraphQL } from './graphql-inspector.mjs';

test('retains response events received while POST metadata is pending', async () => {
  let listener;
  let resolvePost;
  const post = new Promise((resolve) => {
    resolvePost = resolve;
  });
  const contracts = [];
  const client = {
    subscribe(fn) {
      listener = fn;
      return () => {};
    },
    send(method) {
      if (method === 'Network.getRequestPostData') return post;
      return Promise.resolve({ body: '{"data":{"success":true}}', base64Encoded: false });
    },
  };
  const capture = observeGraphQL(client, { onContract: (value) => contracts.push(value) });
  await listener('Network.requestWillBeSent', {
    requestId: '1',
    request: {
      url: 'https://x.com/i/api/graphql/abc/FavoriteTweet',
      method: 'POST',
      hasPostData: true,
    },
  });
  await listener('Network.responseReceived', {
    requestId: '1',
    response: { status: 200, headers: {} },
  });
  await listener('Network.loadingFinished', { requestId: '1' });
  assert.equal(capture.snapshot()[0].bodyState, 'captured');
  assert.equal(contracts.length, 0);
  resolvePost({
    postData: JSON.stringify({ variables: { tweet_id: 'private' }, features: { flag: true } }),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(contracts[0].variables, ['tweet_id']);
  assert.deepEqual(contracts[0].features, ['flag']);
  assert.equal(contracts[0].responseSchema.type, 'object');
  assert.doesNotMatch(JSON.stringify(contracts), /private/);
  capture.close();
});

test('closing preserves pending request metadata for publication', async () => {
  let listener;
  let resolvePost;
  const post = new Promise((resolve) => {
    resolvePost = resolve;
  });
  const contracts = [];
  const client = {
    subscribe(fn) {
      listener = fn;
      return () => {};
    },
    send() {
      return post;
    },
  };
  const capture = observeGraphQL(client, { onContract: (value) => contracts.push(value) });
  await listener('Network.requestWillBeSent', {
    requestId: '1',
    request: {
      url: 'https://x.com/i/api/graphql/abc/FavoriteTweet',
      method: 'POST',
      hasPostData: true,
    },
  });
  capture.close();
  assert.deepEqual(capture.snapshot(), []);
  resolvePost({ postData: JSON.stringify({ variables: { tweet_id: 'private' } }) });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(contracts[0].variables, ['tweet_id']);
  assert.doesNotMatch(JSON.stringify(contracts), /private/);
});

test('a reused request id does not receive stale POST metadata', async () => {
  let listener;
  let resolvePost;
  const post = new Promise((resolve) => {
    resolvePost = resolve;
  });
  const client = {
    subscribe(fn) {
      listener = fn;
      return () => {};
    },
    send() {
      return post;
    },
  };
  const capture = observeGraphQL(client);
  await listener('Network.requestWillBeSent', {
    requestId: '1',
    request: {
      url: 'https://x.com/i/api/graphql/abc/FavoriteTweet',
      method: 'POST',
      hasPostData: true,
    },
  });
  await listener('Network.requestWillBeSent', {
    requestId: '1',
    request: {
      url: 'https://x.com/i/api/graphql/def/HomeTimeline',
      method: 'GET',
    },
  });
  resolvePost({ postData: JSON.stringify({ variables: { tweet_id: 'private' } }) });
  await new Promise((resolve) => setImmediate(resolve));
  const [entry] = capture.snapshot();
  assert.equal(entry.operation, 'HomeTimeline');
  assert.deepEqual(entry.variables, {});
  capture.close();
});

for (const failure of ['reject', 'timeout']) {
  test('publishes a partial contract when POST metadata ' + failure + ' occurs', async () => {
    let listener;
    let resolveContract;
    const published = new Promise((resolve) => {
      resolveContract = resolve;
    });
    const client = {
      subscribe(fn) {
        listener = fn;
        return () => {};
      },
      send(method) {
        if (method === 'Network.getRequestPostData') {
          return failure === 'reject'
            ? Promise.reject(new Error('CDP unavailable'))
            : new Promise(() => {});
        }
        return Promise.resolve({ body: '{"data":{"success":true}}', base64Encoded: false });
      },
    };
    const capture = observeGraphQL(client, { onContract: resolveContract });
    await listener('Network.requestWillBeSent', {
      requestId: 'post',
      request: {
        url: 'https://x.com/i/api/graphql/abc/FavoriteTweet',
        method: 'POST',
        hasPostData: true,
      },
    });
    await listener('Network.responseReceived', {
      requestId: 'post',
      response: { status: 200, headers: {} },
    });
    await listener('Network.loadingFinished', { requestId: 'post' });
    const guard = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('publication stalled')), 2500),
    );
    const contract = await Promise.race([published, guard]);
    assert.equal(contract.operation, 'FavoriteTweet');
    assert.deepEqual(contract.variables, []);
    assert.equal(contract.responseSchema.fields.data.type, 'object');
    capture.close();
  });
}
