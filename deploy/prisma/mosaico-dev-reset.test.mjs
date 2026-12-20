import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { resetMosaicoDev } from './mosaico-dev-reset.mjs';

const accountId = 'a'.repeat(32);

function fixture(failStudio = false) {
  const calls = [];
  const logs = [];
  const tokens = [];
  async function fetchImpl(url, options) {
    if (url.endsWith('/health')) {
      return Response.json({
        status: 'ok',
        database: 'ok',
        environment: 'development',
      });
    }

    if (url.includes('/workers/scripts/')) {
      calls.push([url, options.method]);

      if (options.method === 'GET') {
        return Response.json({
          success: true,
          result: [{ name: 'LISTS_API_TOKEN' }],
        });
      }

      const body = JSON.parse(options.body);
      tokens.push(body.text);
      assert.equal(body.name, 'LISTS_API_TOKEN');

      if (failStudio && url.includes('mosaico-studio-dev')) {
        return new Response('', { status: 503 });
      }

      return Response.json({ success: true });
    }

    assert.equal(url, 'https://dev.mosaico.migos.club/v1/lists?limit=1');
    assert.equal(options.headers.Authorization, 'Bearer ' + tokens.at(-1));

    return Response.json([]);
  }

  return { calls, tokens, logs, fetchImpl };
}

async function setup(t) {
  const home = await mkdtemp(join(tmpdir(), 'mosaico-dev-reset-'));
  t.after(() => rm(home, { recursive: true, force: true }));

  return home;
}

function options(home, fixture, apply) {
  return {
    accountId,
    cloudflareToken: 'test-cf-token',
    home,
    apply,
    fetchImpl: fixture.fetchImpl,
    idle() {},
    log: (line) => fixture.logs.push(line),
  };
}

test('preflight does not change either Worker', async (t) => {
  const home = await setup(t);
  const f = fixture();
  await resetMosaicoDev(options(home, f, false));
  assert.deepEqual(
    f.calls.map((call) => call[1]),
    ['GET', 'GET'],
  );
  assert.equal(f.tokens.length, 0);
});

test('rotation uses one secret and persists protected dev configuration', async (t) => {
  const home = await setup(t);
  const f = fixture();
  await resetMosaicoDev(options(home, f, true));
  assert.equal(f.tokens.length, 2);
  assert.equal(f.tokens[0], f.tokens[1]);
  assert.match(f.tokens[0], /^[a-f0-9]{64}$/);
  assert.equal(
    (await readFile(join(home, '.config/rod/secrets/mosaico-api-dev-token'), 'utf8')).trim(),
    f.tokens[0],
  );
  assert.equal(
    (
      await readFile(join(home, '.local/state/prisma-selkies/sessions/mosaico-environment'), 'utf8')
    ).trim(),
    'development',
  );
  assert.equal(
    f.logs.some((line) => line.includes(f.tokens[0])),
    false,
  );
});

test('partial failure resumes the same pending credential', async (t) => {
  const home = await setup(t);
  const broken = fixture(true);
  await assert.rejects(resetMosaicoDev(options(home, broken, true)), /HTTP 503/);
  const resumed = fixture();
  await resetMosaicoDev(options(home, resumed, true));
  assert.equal(resumed.tokens[0], broken.tokens[0]);
});

test('production configuration is never overwritten', async (t) => {
  const home = await setup(t);
  const state = join(home, '.local/state/prisma-selkies/sessions');
  await mkdir(state, { recursive: true, mode: 0o700 });
  await writeFile(join(state, 'mosaico-environment'), 'production\n', { mode: 0o600 });
  const f = fixture();
  await assert.rejects(resetMosaicoDev(options(home, f, true)), /non-development/);
  assert.equal(f.calls.length, 0);
});
