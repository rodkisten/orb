import assert from 'node:assert/strict';
import { test } from 'node:test';

import { bootstrapCaptureTarget } from './session-mosaico-capture-bootstrap.mjs';

function fixture(options = {}) {
  const calls = [];
  let reads = 0;

  const original = {
    id: 'owned',
    type: 'page',
    url: options.initial ?? 'about:blank',
  };

  const refreshed = {
    id: options.finalId ?? 'owned',
    type: 'page',
    url: options.final ?? 'https://x.com/home',
  };

  const foreign = {
    id: 'manual',
    type: 'page',
    url: 'https://x.com/home',
  };

  const page = {
    async goto(url, settings) {
      calls.push({ url, settings });

      if (options.abortDuringNavigation) {
        options.controller.abort();
      }
    },
  };

  const input = {
    page,
    tabId: 'owned',
    signal: options.controller?.signal,
    async fetchTargets() {
      reads++;

      return [foreign, reads === 1 ? original : refreshed];
    },
  };

  return {
    calls,
    input,
    run: () => bootstrapCaptureTarget(input),
  };
}

test('bootstraps only the owned blank tab', async () => {
  const f = fixture();

  const result = await f.run();

  assert.equal(result.id, 'owned');
  assert.equal(result.url, 'https://x.com/home');

  assert.deepEqual(f.calls, [
    {
      url: 'https://x.com/home',
      settings: {
        waitUntil: 'domcontentloaded',
        timeout: 15000,
      },
    },
  ]);
});

test('reuses an existing X page', async () => {
  const f = fixture({
    initial: 'https://x.com/i/history/likes',
  });

  assert.equal((await f.run()).url, 'https://x.com/i/history/likes');

  assert.equal(f.calls.length, 0);
});

for (const initial of [
  'https://example.com',
  'https://x.com.example.com',
  'https://x.com:8443',
  'file:///tmp/example',
  'chrome://settings',
  'https://user:pass@x.com/home',
]) {
  test(`does not navigate foreign target: ${initial}`, async () => {
    const f = fixture({ initial });

    assert.equal(await f.run(), null);
    assert.equal(f.calls.length, 0);
  });
}

test('never substitutes another tab', async () => {
  const f = fixture({
    finalId: 'replacement',
  });

  assert.equal(await f.run(), null);
});

test('rejects foreign redirect', async () => {
  const f = fixture({
    final: 'https://example.com',
  });

  assert.equal(await f.run(), null);
});

for (const path of ['/login', '/i/flow/login', '/account/access']) {
  test(`stops at authentication route: ${path}`, async () => {
    const f = fixture({
      final: `https://x.com${path}`,
    });

    assert.equal(await f.run(), null);
  });
}

test('missing owned target never navigates', async () => {
  const f = fixture();

  f.input.tabId = 'missing';

  assert.equal(await f.run(), null);
  assert.equal(f.calls.length, 0);
});

test('cancellation before navigation', async () => {
  const controller = new AbortController();
  controller.abort();

  const f = fixture({ controller });

  await assert.rejects(f.run());
  assert.equal(f.calls.length, 0);
});

test('cancellation during navigation', async () => {
  const f = fixture({
    controller: new AbortController(),
    abortDuringNavigation: true,
  });

  await assert.rejects(f.run());
  assert.equal(f.calls.length, 1);
});
