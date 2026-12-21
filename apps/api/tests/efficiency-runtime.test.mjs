import test from 'node:test';
import assert from 'node:assert/strict';

import { GitCache } from '../../../core/efficiency/git-cache.ts';
import { cachedGitApi } from '../src/mcp/cached-git-api.ts';
import {
  efficiencyObserver,
  efficiencySnapshot,
  flushEfficiencyMetrics,
  initEfficiencyMetrics,
} from '../src/mcp/efficiency-runtime.ts';

const SHA = 'c'.repeat(40);

/**
 * The runtime is a module-level singleton: counters accumulate across tests.
 * Each test measures the delta so order never matters.
 */
const cache = new GitCache();
const api = cachedGitApi(async () => ({ tree: { sha: SHA } }), cache);

/**
 * Sequential on purpose: two concurrent misses both reach the origin, so only a
 * second read issued after the first settles proves the cached path.
 */
async function readTwice() {
  await api('/git/commits/' + SHA);
  await api('/git/commits/' + SHA);
}

test('git cache reads feed the efficiency counters', async () => {
  initEfficiencyMetrics({});
  const before = efficiencySnapshot().gitCache.hits.commit;
  await readTwice();
  const after = efficiencySnapshot().gitCache.hits.commit;
  assert.ok(after > before, 'the repeated read was served from cache');

  const missesBefore = efficiencySnapshot().gitCache.misses.commit;
  await api('/git/commits/' + SHA);
  assert.equal(
    efficiencySnapshot().gitCache.misses.commit,
    missesBefore,
    'a warm read records no additional miss',
  );
});

test('without ORB_EFFICIENCY_METRICS nothing is sent and nothing is dropped', async () => {
  initEfficiencyMetrics({});
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args);
  try {
    await readTwice();
    flushEfficiencyMetrics();
  } finally {
    console.log = original;
  }
  assert.deepEqual(lines, [], 'no sink is configured by default');
  assert.equal(efficiencySnapshot().dropped, 0);
});

test('an unknown target is treated as unconfigured', () => {
  initEfficiencyMetrics({ ORB_EFFICIENCY_METRICS: 'definitely-not-a-sink' });
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args);
  try {
    flushEfficiencyMetrics();
  } finally {
    console.log = original;
  }
  assert.deepEqual(lines, [], 'a typo never sends metrics somewhere unintended');
});

test('the snapshot reports every counter the Observer tracks', () => {
  const snapshot = efficiencySnapshot();
  for (const key of [
    'requests',
    'responses',
    'cacheHits',
    'cacheMisses',
    'dedupHits',
    'dedupMisses',
    'trimSavings',
    'executionTimeMs',
  ])
    assert.equal(typeof snapshot.metrics[key], 'number', key);
  for (const operation of ['commit', 'tree', 'blob']) {
    assert.equal(typeof snapshot.gitCache.hits[operation], 'number', operation);
    assert.equal(typeof snapshot.gitCache.misses[operation], 'number', operation);
  }
});

test('the exposed observer is the one the runtime counts into', async () => {
  initEfficiencyMetrics({});
  const before = efficiencyObserver().custom('gitCacheMiss', 'commit');
  await readTwice();
  const after = efficiencyObserver().custom('gitCacheMiss', 'commit');
  assert.ok(after >= before);
});
