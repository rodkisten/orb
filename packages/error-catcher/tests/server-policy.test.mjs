import { test } from 'node:test';
import assert from 'node:assert/strict';
import { eventPolicy, limiter, validDsn } from '../src/policy.ts';

test('server DSN is restricted to the Rustrak origin and numeric project', () => {
  const valid = 'https://0123456789abcdef@errors.migos.club/7';
  assert.equal(validDsn(valid), valid);
  for (const dsn of [undefined, valid + '?secret=x', valid + '/foo', valid.replace('errors.migos.club', 'evil.test'), valid.replace('@', ':password@')]) {
    assert.equal(validDsn(dsn), undefined);
  }
});
test('event policy excludes payloads, cookies, headers, secrets and raw exception text', () => {
  const scrub = eventPolicy('orb-api', 'cloudflare');
  const result = scrub({ type: undefined, event_id: '123', request: { url: 'secret' }, user: { id: 'secret' }, extra: { token: 'secret' }, breadcrumbs: [{ message: 'secret' }], exception: { values: [{ value: 'secret' }] }, tags: { source: 'http_5xx', status: '502', secret: 'secret' } });
  assert.equal(result.tags.status, '502');
  assert.equal(result.tags.service, 'orb-api');
  assert.equal(JSON.stringify(result).includes('secret'), false);
});
test('rate limiter resets after its bounded window', () => {
  let now = 0;
  const allow = limiter(2, 60, () => now);
  assert.equal(allow(), true);
  assert.equal(allow(), true);
  assert.equal(allow(), false);
  now = 60;
  assert.equal(allow(), true);
});
