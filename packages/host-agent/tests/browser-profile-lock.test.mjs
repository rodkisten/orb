import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const root = new URL('../../../browser/', import.meta.url);

test('browser has persistent hostname and generous Chrome shutdown', () => {
  const compose = readFileSync(new URL('compose.yaml', root), 'utf8');
  const supervisor = readFileSync(new URL('supervisord.conf', root), 'utf8');
  assert.match(compose, /hostname:\s*orbrowser/);
  assert.match(compose, /stop_grace_period:\s*45s/);
  assert.match(supervisor, /stopwaitsecs=35/);
  assert.match(supervisor, /stopasgroup=true/);
});

test('healthcheck checks the main process and a foreign-host lock', () => {
  const compose = readFileSync(new URL('compose.yaml', root), 'utf8');
  const script = readFileSync(new URL('scripts/healthcheck.sh', root), 'utf8');
  assert.match(compose, /orbrowser-healthcheck/);
  assert.match(script, /--user-data-dir=\/data\/profiles\/default/);
  assert.match(script, /SingletonLock/);
  assert.doesNotMatch(script, /rm\s+.*Singleton/);
});
