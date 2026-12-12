import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportHostError } from '../src/report-error.mjs';
test('Host telemetry sends a sanitized envelope only to Rustrak', async () => {
  const dsn = 'https://0123456789abcdef@errors.migos.club/7';
  const send = async (url, opts) => {
    assert.equal(url.origin, 'https://errors.migos.club');
    assert.equal(url.pathname, '/api/7/envelope/');
    const event = JSON.parse(opts.body.split('\n')[2]);
    assert.equal(event.tags.service, 'orb-host-agent');
    assert.equal(event.exception.values[0].value, 'execution_unconfirmed');
    assert.ok(!opts.body.includes('private token'));
    return { ok: true };
  };
  assert.equal(await reportHostError('private token', { dsn, send }), true);
  assert.equal(reportHostError('startup_failed', { dsn: 'https://0123456789abcdef@evil.test/7', send }), undefined);
});
