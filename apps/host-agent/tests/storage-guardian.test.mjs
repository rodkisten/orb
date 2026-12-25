import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runStorageGuardian } from '../src/worktrees/storage-guardian.mjs';

function fixture() {
  const calls = [];
  const sessions = Array.from({ length: 5 }, (_, index) => ({
    id: String(index),
    project: 'orb',
    state: 'ready',
    updated_at: index,
  }));

  const engine = {
    storageSessions: () => sessions,

    async storageUsage() {
      return {
        pressurePercent: 90,
        availableBytes: 1000,
      };
    },

    async storageEvict(id, options) {
      calls.push(['evict', id, options.apply]);

      return { id, removed: [] };
    },

    async gcPlan(options) {
      calls.push(['plan']);

      assert.equal(options.policy.idleMs, 72 * 60 * 60 * 1000);

      const recent = await options.inspectExternal(sessions.at(-1));

      assert.equal(recent.busy, true);

      return [];
    },

    async gcApply(options) {
      calls.push(['apply']);

      return {
        plan: await this.gcPlan(options),
        results: [],
      };
    },
  };

  return { engine, calls };
}

test('plan mode never requests mutation', async () => {
  const { engine, calls } = fixture();

  const result = await runStorageGuardian({
    engine,
    mode: 'plan',
    inspectExternal: async () => ({
      busy: false,
      openPr: false,
    }),
  });

  assert.equal(result.protectedRecent, 3);
  assert.equal(result.pressure, true);

  assert.deepEqual(calls, [['evict', '0', false], ['evict', '1', false], ['plan']]);
});

test('apply evicts dependencies before native GC', async () => {
  const { engine, calls } = fixture();

  await runStorageGuardian({
    engine,
    mode: 'apply',
    inspectExternal: async () => ({
      busy: false,
      openPr: false,
    }),
  });

  assert.deepEqual(calls, [['evict', '0', true], ['evict', '1', true], ['apply'], ['plan']]);
});
