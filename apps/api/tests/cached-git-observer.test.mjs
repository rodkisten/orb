import test from 'node:test';
import assert from 'node:assert/strict';

import { GitCache } from '../../../core/efficiency/git-cache.ts';
import { cachedGitApi, setGitCacheObserver } from '../src/mcp/cached-git-api.ts';

const COMMIT = 'a'.repeat(40);
const TREE = 'b'.repeat(40);

function fakeApi(calls) {
  return async (path) => {
    calls.push(path);
    if (path.startsWith('/git/commits/')) return { tree: { sha: TREE } };
    if (path.startsWith('/git/trees/')) return { truncated: false, tree: [] };
    return { object: { sha: COMMIT } };
  };
}

test('the observer sees one miss and one hit per repeated immutable read', async () => {
  const calls = [];
  const events = [];
  const cache = new GitCache();
  const api = cachedGitApi(fakeApi(calls), cache);

  setGitCacheObserver((event) => events.push(event));
  try {
    await api('/git/commits/' + COMMIT);
    await api('/git/commits/' + COMMIT);
  } finally {
    setGitCacheObserver(undefined);
  }

  assert.deepEqual(events, [
    { operation: 'commit', hit: false },
    { operation: 'commit', hit: true },
  ]);
  assert.equal(calls.length, 1, 'the second read never reached the transport');
});

test('mutable paths are never reported because they are never cached', async () => {
  const calls = [];
  const events = [];
  const cache = new GitCache();
  const api = cachedGitApi(fakeApi(calls), cache);

  setGitCacheObserver((event) => events.push(event));
  try {
    await api('/git/ref/heads/main');
    await api('/compare/a...b');
  } finally {
    setGitCacheObserver(undefined);
  }

  assert.deepEqual(events, []);
  assert.equal(calls.length, 2);
});

test('a throwing observer cannot break a Git read', async () => {
  const calls = [];
  const cache = new GitCache();
  const api = cachedGitApi(fakeApi(calls), cache);

  setGitCacheObserver(() => {
    throw new Error('observer exploded');
  });
  try {
    const first = await api('/git/commits/' + COMMIT);
    const second = await api('/git/commits/' + COMMIT);
    assert.deepEqual(first, { tree: { sha: TREE } });
    assert.deepEqual(second, first);
  } finally {
    setGitCacheObserver(undefined);
  }
  assert.equal(calls.length, 1, 'the cache still filled despite the failing observer');
});

test('unregistering the observer stops reporting', async () => {
  const calls = [];
  const events = [];
  const cache = new GitCache();
  const api = cachedGitApi(fakeApi(calls), cache);

  setGitCacheObserver((event) => events.push(event));
  await api('/git/trees/' + TREE);
  setGitCacheObserver(undefined);
  await api('/git/trees/' + TREE);

  assert.deepEqual(
    events.map((event) => event.operation),
    ['tree'],
  );
});
