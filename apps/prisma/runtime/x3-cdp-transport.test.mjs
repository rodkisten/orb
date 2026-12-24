import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { connectPage } from './x3-cdp.mjs';

const target = {
  webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/test',
};

class FakeSocket extends EventTarget {
  readyState = 0;

  constructor() {
    super();

    queueMicrotask(() => {
      if (this.readyState !== 0) return;

      this.readyState = 1;
      this.dispatchEvent(new Event('open'));
    });
  }

  send(raw) {
    const request = JSON.parse(raw);

    if (request.method === 'Test.pending') {
      return;
    }

    queueMicrotask(() => {
      if (this.readyState !== 1) return;

      this.dispatchEvent(
        new MessageEvent('message', {
          data: JSON.stringify({
            id: request.id,
            result: { ok: true },
          }),
        }),
      );
    });
  }

  close() {
    if (this.readyState === 3) return;

    this.readyState = 3;

    this.dispatchEvent(new Event('close'));
  }
}

async function connect(options = {}) {
  return connectPage(target, {
    timeoutMs: 30,
    WebSocketImpl: FakeSocket,
    ...options,
  });
}

test('connection survives handshake deadline', async () => {
  const page = await connect();

  try {
    await sleep(100);

    assert.deepEqual(await page.send('Test.ok'), { ok: true });
  } finally {
    page.close();
  }
});

test('command timeout preserves connection', async () => {
  const page = await connect();

  try {
    await assert.rejects(page.send('Test.pending'), /command timeout/);

    assert.deepEqual(await page.send('Test.ok'), { ok: true });
  } finally {
    page.close();
  }
});

test('closing rejects pending commands', async () => {
  const page = await connect({
    commandTimeoutMs: 1000,
  });

  const pending = page.send('Test.pending');

  const rejection = assert.rejects(pending, /connection closed/);

  page.close();

  await rejection;

  await assert.rejects(page.send('Test.ok'), /unavailable/);
});

test('close is idempotent', async () => {
  const page = await connect();

  page.close();
  page.close();
});

test('handshake timeout is bounded', async () => {
  class NeverOpens extends EventTarget {
    readyState = 0;

    close() {
      this.readyState = 3;
      this.dispatchEvent(new Event('close'));
    }
  }

  await assert.rejects(
    connect({
      WebSocketImpl: NeverOpens,
    }),
    /handshake timeout/,
  );
});

test('rejects non-local debugger endpoints', async () => {
  await assert.rejects(
    connectPage({
      webSocketDebuggerUrl: 'ws://example.com:9222/devtools/page/test',
    }),
    /Invalid CDP endpoint/,
  );
});
