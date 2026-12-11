import test from 'node:test';
import assert from 'node:assert/strict';
import { readServiceConfig } from '../src/config.mjs';

const env = {
  ORB_HOST_TOKEN: 'x'.repeat(32),
  ORB_HOST_ROOT: '/home/rod/code',
  ORB_HOST_DATA: '/home/rod/.local/share/orb-host-agent',
  ORB_HOST_PROJECTS: '/etc/orb-host-agent.projects.json',
};

test('service config has safe defaults', () => {
  const config = readServiceConfig(env);
  assert.equal(config.port, 8790);
  assert.match(config.path, /pnpm/);
});

test('service config rejects unsafe values', () => {
  assert.throws(() => readServiceConfig({ ...env, ORB_HOST_PORT: '0' }));
  assert.throws(() => readServiceConfig({ ...env, ORB_HOST_ROOT: 'relative' }));
  assert.throws(() => readServiceConfig({ ...env, ORB_HOST_TOKEN: 'short' }));
});
