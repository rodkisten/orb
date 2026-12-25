import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createDomCaptureExecutor,
  normalizeCaptureBudget,
} from './session-mosaico-capture-executor.mjs';

function fixture(pages, overrides = {}) {
  let index = 0;
  let scrolls = 0;

  const adapter = {
    async inspect() {
      return {
        identityVerified: true,
        routeVerified: true,
      };
    },

    async snapshot() {
      return {
        rows: pages[Math.min(index, pages.length - 1)],
      };
    },

    async scroll() {
      index++;
      scrolls++;
      return { moved: true };
    },

    ...overrides,
  };

  return {
    executor: createDomCaptureExecutor({ adapter }),
    scrollCount: () => scrolls,
  };
}

test('deduplicates across scroll rounds', async () => {
  const { executor } = fixture([
    [{ id: '1' }, { id: '2' }],
    [{ id: '2' }, { id: '3' }],
  ]);

  const result = await executor.run({
    budget: { maxScrolls: 1 },
  });

  assert.equal(result.unique, 3);
  assert.equal(result.duplicates, 1);
  assert.equal(result.matched.length, 3);
  assert.equal(result.eligible, true);
});

test('stops at post limit', async () => {
  const { executor, scrollCount } = fixture([[{ id: '1' }, { id: '2' }]]);

  const result = await executor.run({
    budget: { maxPosts: 2 },
  });

  assert.equal(result.reason, 'POST_LIMIT');
  assert.equal(scrollCount(), 0);
});

test('stops after repeated identical snapshots', async () => {
  const { executor } = fixture([[{ id: '1' }]]);

  const result = await executor.run({
    budget: { maxIdleRounds: 2 },
  });

  assert.equal(result.reason, 'NO_NEW_POSTS');
  assert.equal(result.snapshots, 3);
});

test('stops when scrolling does not move', async () => {
  const { executor } = fixture([[{ id: '1' }]], {
    async scroll() {
      return { moved: false };
    },
  });

  const result = await executor.run();

  assert.equal(result.reason, 'NO_SCROLL_MOVEMENT');
});

test('refuses unconfirmed account', async () => {
  const { executor } = fixture([[{ id: '1' }]], {
    async inspect() {
      return {
        identityVerified: false,
        routeVerified: true,
      };
    },
  });

  const result = await executor.run();

  assert.equal(result.reason, 'ACCOUNT_UNCONFIRMED');
  assert.equal(result.eligible, false);
  assert.equal(result.matched.length, 0);
});

test('refuses unconfirmed route', async () => {
  const { executor } = fixture([[{ id: '1' }]], {
    async inspect() {
      return {
        identityVerified: true,
        routeVerified: false,
      };
    },
  });

  const result = await executor.run();

  assert.equal(result.reason, 'ROUTE_UNCONFIRMED');
  assert.equal(result.eligible, false);
});

test('stops before expired lease', async () => {
  const { executor } = fixture([[{ id: '1' }]]);

  const result = await executor.run({
    leaseUntil: Date.now() + 1000,
  });

  assert.equal(result.reason, 'LEASE_LOST');
  assert.equal(result.snapshots, 0);
});

test('honors cancellation', async () => {
  const controller = new AbortController();

  const { executor } = fixture([[{ id: '1' }]]);

  controller.abort();

  const result = await executor.run({
    signal: controller.signal,
  });

  assert.equal(result.reason, 'ABORTED');
  assert.equal(result.eligible, false);
});

test('keeps uncertain posts out of matched results', async () => {
  const { executor } = fixture([[{ id: '1', video: true }]]);

  const result = await executor.run({
    filters: {
      media: 'video',
      retweets: false,
    },
    budget: { maxScrolls: 0 },
  });

  assert.equal(result.matched.length, 0);
  assert.equal(result.unknown.length, 1);
});

test('discards delivery eligibility after rate limit', async () => {
  let calls = 0;

  const { executor } = fixture([[{ id: '1' }]], {
    async inspect() {
      calls++;

      return {
        identityVerified: true,
        routeVerified: true,
        rateLimited: calls >= 3,
      };
    },
  });

  const result = await executor.run();

  assert.equal(result.reason, 'RATE_LIMITED');
  assert.equal(result.eligible, false);
  assert.equal(result.matched.length, 0);
});

test('rejects snapshot after identity changes', async () => {
  let calls = 0;

  const { executor } = fixture([[{ id: '1' }]], {
    async inspect() {
      calls++;

      return {
        identityVerified: calls === 1,
        routeVerified: true,
      };
    },
  });

  const result = await executor.run();

  assert.equal(result.unique, 0);
  assert.equal(result.eligible, false);
});

test('bounds execution duration', async () => {
  let clock = 0;

  const executor = createDomCaptureExecutor({
    now: () => clock,

    adapter: {
      async inspect() {
        return {
          identityVerified: true,
          routeVerified: true,
        };
      },

      async snapshot() {
        return { rows: [{ id: '1' }] };
      },

      async scroll() {
        clock += 2000;
        return { moved: true };
      },
    },
  });

  const result = await executor.run({
    budget: { maxDurationMs: 1000 },
  });

  assert.equal(result.reason, 'TIME_LIMIT');
});

test('rejects excessive budgets', () => {
  assert.throws(() => normalizeCaptureBudget({ maxScrolls: 1000 }), /INVALID_CAPTURE_BUDGET/);
});

test('never claims DOM exhaustion as complete', async () => {
  const { executor } = fixture([[]]);

  const result = await executor.run({
    budget: { maxScrolls: 0 },
  });

  assert.equal(result.complete, false);
  assert.equal(result.checkpoint.strategy, 'dom');
  assert.equal('cursor' in result.checkpoint, false);
});
