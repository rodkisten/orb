import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EfficiencyCache, LRUCache, memoize } from './cache.ts';
import { DedupCache, createDedupMiddleware } from './dedup.ts';
import { estimateTokens, trimHead, trimTail, trimSmart, trimContent } from './trim.ts';
import { Observer } from './observe.ts';
import { WorkspaceIndexer } from './index-workspaces.ts';
import { WorkspaceMemoryCache } from './workspace-cache.ts';
import { RepositoryCache } from './repo-cache.ts';
import { GitCache } from './git-cache.ts';
import { JobBatcher } from './job-batch.ts';
import { Telemetry } from './telemetry.ts';
import { ReplyOptimizer } from './reply.ts';

test('EfficiencyCache stores, expires and iterates values', async () => {
  const cache = new EfficiencyCache();
  cache.set('a', 1);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('missing'), undefined);
  assert.equal(cache.size(), 1);

  cache.set('short', 2, 5);
  await new Promise((resolve) => setTimeout(resolve, 12));
  assert.equal(cache.get('short'), undefined);
  assert.deepEqual(
    [...cache.entries()].map(([k, v]) => [k, v]),
    [['a', 1]],
  );

  assert.equal(cache.delete('a'), true);
  assert.equal(cache.size(), 0);
});

test('LRUCache evicts oldest entries and exposes entries()', () => {
  const cache = new LRUCache(2);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('c', 3);
  assert.equal(cache.get('a'), undefined);
  assert.equal(cache.size(), 2);
  assert.deepEqual(
    [...cache.entries()].map(([k]) => k),
    ['b', 'c'],
  );
});

test('memoize caches results and exposes clear/delete', () => {
  let calls = 0;
  const fn = memoize((n) => {
    calls++;
    return n * 2;
  });
  assert.equal(fn(2), 4);
  assert.equal(fn(2), 4);
  assert.equal(calls, 1);
  fn.clear();
  fn(2);
  assert.equal(calls, 2);
});

test('DedupCache returns undefined after TTL and bounds size', async () => {
  const cache = new DedupCache(10, 2);
  cache.set('k', 'v');
  assert.equal(cache.get('k'), 'v');
  assert.equal(cache.getString('k'), 'v');
  assert.equal(cache.has('k'), true);

  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(cache.getString('k'), undefined);

  cache.setString('a', '1');
  cache.setString('b', '2');
  cache.setString('c', '3');
  assert.equal(cache.size(), 2);
  assert.equal(cache.getString('a'), undefined);
});

test('caches expose cumulative hit/miss counters', async () => {
  const efficiency = new EfficiencyCache();
  efficiency.set('hit', 1);
  efficiency.set('expiring', 2, 5);
  assert.equal(efficiency.get('hit'), 1);
  assert.equal(efficiency.get('never-set'), undefined);
  await new Promise((resolve) => setTimeout(resolve, 12));
  assert.equal(efficiency.get('expiring'), undefined);
  assert.deepEqual(efficiency.hits(), { hits: 1, misses: 2 });

  const git = new GitCache();
  git.set('commit', 'a'.repeat(40), { sha: 'a' });
  assert.deepEqual(git.get('commit', 'a'.repeat(40)), { sha: 'a' });
  assert.equal(git.get('commit', 'b'.repeat(40)), undefined);
  assert.deepEqual(git.hits(), { hits: 1, misses: 1 });

  const dedup = new DedupCache(10, 2);
  dedup.setString('k', 'v');
  assert.equal(dedup.getString('k'), 'v');
  assert.equal(dedup.getString('absent'), undefined);
  assert.deepEqual(dedup.hits(), { hits: 1, misses: 1 });
});

test('dedup middleware only deduplicates GET requests', async () => {
  const middleware = createDedupMiddleware();
  let calls = 0;
  const next = async (req) => {
    calls++;
    return `body:${req.url}`;
  };

  assert.equal(await middleware({ method: 'GET', url: '/a' }, next), 'body:/a');
  assert.equal(await middleware({ method: 'GET', url: '/a' }, next), 'body:/a');
  assert.equal(calls, 1);

  await middleware({ method: 'POST', url: '/a' }, next);
  await middleware({ method: 'POST', url: '/a' }, next);
  assert.equal(calls, 3);
});

test('trim helpers reduce oversized content', () => {
  assert.equal(estimateTokens('abcd'), 1);
  const long = 'x'.repeat(400);
  assert.ok(trimTail(long, 10).length < long.length);
  assert.ok(trimHead(long, 10).length < long.length);

  const lines = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n');
  const smart = trimSmart(lines, 20);
  assert.ok(estimateTokens(smart) <= 40);
  assert.match(smart, /trimmed/);
  assert.equal(trimContent('short', { maxTokens: 100 }), 'short');
});

test('Observer records metrics and reports', () => {
  const observer = new Observer();
  observer.request();
  observer.response();
  observer.cacheHit();
  observer.cacheMiss();
  observer.dedupHit();
  observer.trimSavings(10);
  observer.executionTime(5);
  const metrics = observer.getMetrics();
  assert.equal(metrics.requests, 1);
  assert.equal(metrics.cacheHits, 1);
  assert.equal(metrics.trimSavings, 10);
  assert.match(observer.report(), /Cache Hit Rate: 50.0%/);
  observer.reset();
  assert.equal(observer.getMetrics().requests, 0);
});

test('WorkspaceIndexer indexes and queries files', () => {
  const indexer = new WorkspaceIndexer();
  indexer.createIndex('ws', '/root');
  indexer.addFile('ws', 'src/a.ts', 10, 'h1');
  indexer.addFile('ws', 'src/b.js', 20, 'h2');
  const index = indexer.getIndex('ws');
  assert.equal(index?.files.size, 2);
  assert.equal(index?.directories.has('src'), true);
  assert.equal(indexer.query('ws', '\\.ts$').length, 1);
  indexer.removeFile('ws', 'src/a.ts');
  assert.equal(indexer.getIndex('ws')?.files.size, 1);
});

test('WorkspaceMemoryCache stores entries and evicts oldest', () => {
  const cache = new WorkspaceMemoryCache(1);
  const entry = () => ({
    files: new Map(),
    metadata: { lastAccessed: Date.now(), accessedCount: 0 },
  });
  cache.set('a', entry());
  assert.ok(cache.get('a'));
  cache.set('b', entry());
  assert.equal(cache.stats().size, 1);
  assert.equal(cache.get('a'), undefined);
  cache.clear();
  assert.equal(cache.stats().size, 0);
});

test('RepositoryCache caches metadata and state', () => {
  const cache = new RepositoryCache();
  cache.setMetadata('repo', {
    id: 'repo',
    name: 'repo',
    path: '/repo',
    defaultBranch: 'main',
    remotes: new Map(),
    lastUpdated: Date.now(),
  });
  assert.equal(cache.getMetadata('repo')?.defaultBranch, 'main');
  cache.setState('repo', 'k', { v: 1 });
  assert.deepEqual(cache.getState('repo', 'k'), { v: 1 });
  assert.deepEqual(cache.size(), { metadata: 1, state: 1 });
  cache.delete('repo');
  assert.deepEqual(cache.size(), { metadata: 0, state: 0 });
});

test('GitCache caches operations per key and expires', async () => {
  const cache = new GitCache();
  cache.set('status', 'main', { clean: true }, 5);
  assert.deepEqual(cache.get('status', 'main'), { clean: true });
  assert.equal(cache.get('diff', 'main'), undefined);
  await new Promise((resolve) => setTimeout(resolve, 12));
  assert.equal(cache.get('status', 'main'), undefined);
  cache.set('log', 'main', ['a']);
  assert.equal(cache.size(), 1);
});

test('JobBatcher batches by type and resolves results', async () => {
  const batcher = new JobBatcher(2, 50);
  const [a, b] = await Promise.all([
    batcher.add({ id: '1', type: 'x', payload: null, priority: 1, timestamp: 0 }),
    batcher.add({ id: '2', type: 'x', payload: null, priority: 2, timestamp: 0 }),
  ]);
  assert.deepEqual(a, { jobId: '1', success: true });
  assert.deepEqual(b, { jobId: '2', success: true });
  assert.deepEqual(batcher.stats(), { pending: 0, maxSize: 2, timeoutMs: 50 });
});

test('JobBatcher flushes pending jobs after the timeout', async () => {
  const batcher = new JobBatcher(10, 10);
  const result = await batcher.add({
    id: 'z',
    type: 'y',
    payload: null,
    priority: 0,
    timestamp: 0,
  });
  assert.deepEqual(result, { jobId: 'z', success: true });
});

test('Telemetry records points and flushes', () => {
  const telemetry = new Telemetry({ maxPoints: 2, enabled: true });
  telemetry.counter('calls');
  telemetry.gauge('size', 5);
  telemetry.histogram('dist', 3);
  telemetry.startTimer('op');
  telemetry.stopTimer('op');
  assert.ok(telemetry.stats().pending >= 0);
  telemetry.flush();
  assert.equal(telemetry.stats().pending, 0);

  const disabled = new Telemetry({ enabled: false });
  disabled.counter('x');
  assert.equal(disabled.stats().pending, 0);
});

test('Telemetry delivers to the sink and counts drops without one', async () => {
  const batches = [];
  const telemetry = new Telemetry({ sink: (points) => batches.push(points) });
  telemetry.counter('a', 2);
  telemetry.gauge('b', 7);
  telemetry.flush();
  assert.equal(batches.length, 1);
  assert.deepEqual(
    batches[0].map((p) => [p.name, p.type, p.value]),
    [
      ['a', 'count', 2],
      ['b', 'gauge', 7],
    ],
  );
  assert.equal(telemetry.stats().dropped, 0);

  // No sink: the batch is discarded, never silently "sent".
  const sinkless = new Telemetry();
  sinkless.counter('c');
  sinkless.flush();
  assert.equal(sinkless.stats().dropped, 1);

  // A failing sink drops the batch instead of surfacing the error.
  const failing = new Telemetry({
    sink: () => {
      throw new Error('sink down');
    },
  });
  failing.counter('d');
  failing.flush();
  assert.equal(failing.stats().dropped, 1);

  const rejecting = new Telemetry({ sink: () => Promise.reject(new Error('offline')) });
  rejecting.counter('e');
  rejecting.flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(rejecting.stats().dropped, 1);
});

test('ReplyOptimizer caches identical prompts', async () => {
  const optimizer = new ReplyOptimizer();
  const request = { id: '1', context: {}, prompt: 'hello', type: 'compact', timestamp: 0 };
  const first = await optimizer.generate(request);
  const second = await optimizer.generate(request);
  assert.equal(first.cached, false);
  assert.equal(second.cached, true);
  assert.equal(first.content, second.content);
  assert.equal(optimizer.stats().cacheSize, 1);
  optimizer.clear();
  assert.equal(optimizer.stats().cacheSize, 0);
});

test('compactValue keeps valid JSON and truncates large arrays/strings', async () => {
  const { compactValue } = await import('./trim.ts');
  const small = { a: 1, b: 'ok' };
  assert.equal(compactValue(small, 4000), small, 'small payload is untouched');

  const big = {
    files: Array.from({ length: 2000 }, (_, i) => ({ path: `f${i}.ts`, content: 'x' })),
    note: 'n'.repeat(9000),
  };
  const out = compactValue(big, 200);
  const serialized = JSON.stringify(out);
  assert.doesNotThrow(() => JSON.parse(serialized), 'output must stay valid JSON');
  assert.ok(out.files.length < big.files.length, 'array truncated');
  assert.match(out.files.at(-1), /__truncated/, 'truncation is explicit');
  assert.ok(out.note.length < big.note.length, 'string clipped');
  assert.match(out.note, /…\(\+\d+ chars\)/);
  assert.ok(serialized.length <= 200 * 4, 'stays within the char budget');
});
