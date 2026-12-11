import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isHealthyHost } from './host-health.mjs';

const valid = {
  user: 'rod',
  root: '/home/rod/code',
  nodeVersion: 'v22.23.5',
  runtimeSha: 'a'.repeat(40),
  pathEntries: ['/usr/bin'],
};

test('accepts the current Host Agent contract', () => {
  assert.equal(isHealthyHost(valid), true);
});

test('rejects incomplete or invalid runtime identity', () => {
  for (const key of Object.keys(valid))
    assert.equal(isHealthyHost({ ...valid, [key]: null }), false);

  assert.equal(isHealthyHost({ ...valid, runtimeSha: 'main' }), false);
  assert.equal(isHealthyHost(null), false);
});
