import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  classifyDependencyEviction,
  guardianGcPolicy,
  recentSessionIds,
  storagePolicyFromEnv,
} from '../src/worktrees/storage-policy.mjs';

const hour = 60 * 60 * 1000;
const now = 100 * hour;
const policy = storagePolicyFromEnv({});

const session = {
  id: 'a',
  project: 'orb',
  state: 'ready',
  pinned: 0,
  updated_at: 0,
};

const evidence = {
  pinned: false,
  busy: false,
  recent: false,
  dirty: false,
  unpublished: false,
  registered: true,
};

test('guardian policy defaults', () => {
  assert.equal(policy.dependencyIdleMs, 6 * hour);
  assert.equal(policy.worktreeIdleMs, 72 * hour);
  assert.equal(policy.keepRecent, 3);
  assert.equal(policy.diskPressurePercent, 85);
  assert.equal(policy.intervalMs, 30 * 60000);
});

test('guardian policy supports environment overrides', () => {
  const configured = storagePolicyFromEnv({
    ORB_STORAGE_DEPENDENCY_HOURS: '12',
    ORB_STORAGE_KEEP_RECENT: '5',
  });

  assert.equal(configured.dependencyIdleMs, 12 * hour);
  assert.equal(configured.keepRecent, 5);
});

test('invalid configuration fails closed', () => {
  for (const value of ['0', '-1', 'NaN', '1.5', '99999']) {
    assert.throws(() =>
      storagePolicyFromEnv({
        ORB_STORAGE_DEPENDENCY_HOURS: value,
      }),
    );
  }
});

test('eligible only with positive evidence', () => {
  assert.equal(classifyDependencyEviction(session, evidence, now, policy).eligible, true);

  for (const key of Object.keys(evidence)) {
    for (const value of [undefined, !evidence[key]]) {
      assert.equal(
        classifyDependencyEviction(session, { ...evidence, [key]: value }, now, policy).eligible,
        false,
      );
    }
  }
});

test('pinned and non-ready sessions are protected', () => {
  for (const overrides of [
    { pinned: 1 },
    { state: 'discarding' },
    { state: 'creating' },
    { state: 'failed' },
  ]) {
    assert.equal(
      classifyDependencyEviction({ ...session, ...overrides }, evidence, now, policy).eligible,
      false,
    );
  }
});

test('dependency retention boundary is six hours', () => {
  for (const [age, expected] of [
    [6 * hour - 1, false],
    [6 * hour, true],
    [6 * hour + 1, true],
  ]) {
    assert.equal(
      classifyDependencyEviction({ ...session, updated_at: now - age }, evidence, now, policy)
        .eligible,
      expected,
    );
  }
});

test('recent protection is independent per project', () => {
  const sessions = ['orb', 'jardim'].flatMap((project) =>
    Array.from({ length: 5 }, (_, i) => ({
      ...session,
      project,
      id: project + i,
      updated_at: i,
      state: i === 4 ? 'discarded' : 'ready',
    })),
  );

  assert.deepEqual([...recentSessionIds(sessions, 3)].sort(), [
    'jardim1',
    'jardim2',
    'jardim3',
    'orb1',
    'orb2',
    'orb3',
  ]);
});

test('merged sessions cannot bypass guardian retention', () => {
  assert.deepEqual(guardianGcPolicy(policy), {
    idleMs: 72 * hour,
    mergedMs: 72 * hour,
  });
});

test('invalid retention evidence never permits eviction', () => {
  for (const invalid of [NaN, Infinity, -Infinity, undefined]) {
    assert.equal(
      classifyDependencyEviction({ ...session, updated_at: invalid }, evidence, now, policy)
        .eligible,
      false,
    );

    assert.equal(classifyDependencyEviction(session, evidence, invalid, policy).eligible, false);

    assert.equal(
      classifyDependencyEviction(session, evidence, now, { ...policy, dependencyIdleMs: invalid })
        .eligible,
      false,
    );
  }

  assert.equal(
    classifyDependencyEviction(session, evidence, now, { ...policy, dependencyIdleMs: -1 })
      .eligible,
    false,
  );

  assert.equal(
    classifyDependencyEviction({ ...session, updated_at: now + hour }, evidence, now, policy)
      .eligible,
    false,
  );
});

test('omitted clock uses current time', () => {
  const old = {
    ...session,
    updated_at: Date.now() - 24 * hour,
  };

  assert.equal(classifyDependencyEviction(old, evidence).eligible, true);

  assert.equal(classifyDependencyEviction(old, evidence, undefined, policy).eligible, false);
});
