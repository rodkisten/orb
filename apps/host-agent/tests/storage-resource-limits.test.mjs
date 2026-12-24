import assert from 'node:assert/strict';
import { test } from 'node:test';

import { resourceLimitsFromEnv } from '../src/worktrees/resource-guard.mjs';

test('capacity defaults remain backwards compatible', () => {
  const limits = resourceLimitsFromEnv({});

  assert.equal(limits.activeSessions, 64);
  assert.equal(limits.activeSessionsPerProject, 16);
  assert.equal(limits.minimumFreeBytes, 1024 ** 3);
});

test('capacity accepts explicit configuration', () => {
  const limits = resourceLimitsFromEnv({
    ORB_WORKTREE_MAX_ACTIVE: '128',
    ORB_WORKTREE_MAX_PER_PROJECT: '48',
    ORB_WORKTREE_MIN_FREE_GIB: '5',
  });

  assert.equal(limits.activeSessions, 128);
  assert.equal(limits.activeSessionsPerProject, 48);
  assert.equal(limits.minimumFreeBytes, 5 * 1024 ** 3);
});

test('invalid capacity is rejected', () => {
  assert.throws(() =>
    resourceLimitsFromEnv({
      ORB_WORKTREE_MAX_ACTIVE: '0',
    }),
  );

  assert.throws(() =>
    resourceLimitsFromEnv({
      ORB_WORKTREE_MAX_ACTIVE: '10',
      ORB_WORKTREE_MAX_PER_PROJECT: '20',
    }),
  );
});
