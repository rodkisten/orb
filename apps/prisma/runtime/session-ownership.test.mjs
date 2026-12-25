import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionRegistry } from './session-registry.mjs';

function fixture() {
  let time = 0;

  const page = {
    closed: false,
    activations: 0,
    isClosed() {
      return this.closed;
    },
    async close() {
      this.closed = true;
    },
    async bringToFront() {
      this.activations++;
    },
  };

  const registry = createSessionRegistry({
    context: {
      async newPage() {
        return page;
      },
    },
    ttlMs: 100,
    now: () => time,
  });

  return {
    page,
    registry,
    advance(ms) {
      time += ms;
    },
  };
}

test('pause preserves identity and activates the same tab', async () => {
  const { registry, page } = fixture();
  const { id } = await registry.open();
  const paused = await registry.pause(id);

  assert.equal(paused.id, id);
  assert.equal(paused.mode, 'manual');
  assert.equal(page.activations, 1);
  assert.equal(page.closed, false);
});

test('manual ownership blocks automation', async () => {
  const { registry } = fixture();
  const { id } = await registry.open();

  await registry.pause(id);

  await assert.rejects(
    registry.run(id, () => {}),
    { code: 'SESSION_MANUAL' },
  );
});

test('resume restores the original page', async () => {
  const { registry, page } = fixture();
  const { id } = await registry.open();

  await registry.pause(id);

  const resumed = registry.resume(id);

  assert.equal(resumed.mode, 'automation');
  assert.equal(resumed.id, id);
  assert.equal(await registry.run(id, (current) => current), page);
});

test('manual tabs survive expiration sweeps', async () => {
  const { registry, page, advance } = fixture();
  const { id } = await registry.open();

  await registry.pause(id);
  advance(1000);
  await registry.sweep();

  assert.equal(page.closed, false);
  assert.equal(registry.list().length, 1);
});

test('manual tabs cannot be closed remotely', async () => {
  const { registry, page } = fixture();
  const { id } = await registry.open();

  await registry.pause(id);

  await assert.rejects(registry.close(id), { code: 'SESSION_MANUAL' });

  assert.equal(page.closed, false);
});

test('manual tabs survive daemon shutdown', async () => {
  const { registry, page } = fixture();
  const { id } = await registry.open();

  await registry.pause(id);
  await registry.stop();

  assert.equal(page.closed, false);
});

test('pause drains an active operation', async () => {
  const { registry } = fixture();
  const { id } = await registry.open();

  let completed = false;

  const running = registry.run(id, async (_, signal) => {
    if (!signal.aborted) {
      await new Promise((resolve) => {
        signal.addEventListener('abort', resolve, { once: true });
      });
    }

    completed = true;
  });

  await registry.pause(id);
  await running;

  assert.equal(completed, true);
  assert.equal(registry.list()[0].mode, 'manual');
});

test('legacy takeover still releases the session', async () => {
  const { registry, page } = fixture();
  const { id } = await registry.open();

  await registry.pause(id);
  await registry.takeover(id);

  assert.equal(registry.list().length, 0);
  assert.equal(page.closed, false);
});

test('pause is idempotent', async () => {
  const { registry, page } = fixture();
  const { id } = await registry.open();

  await registry.pause(id);
  await registry.pause(id);

  assert.equal(page.activations, 1);
});

test('closed manual tabs are removed from inventory', async () => {
  const { registry, page } = fixture();
  const { id } = await registry.open();

  await registry.pause(id);
  await page.close();
  await registry.sweep();

  assert.equal(registry.list().length, 0);
});

test('manual ownership receives a renewed automation TTL', async () => {
  const { registry, advance } = fixture();
  const { id } = await registry.open();

  await registry.pause(id);

  advance(1000);

  const resumed = registry.resume(id);

  assert.equal(resumed.expiresAt, 1100);
  assert.equal(resumed.mode, 'automation');

  await registry.stop();
});

test('resume rejects an already automated session', async () => {
  const { registry } = fixture();
  const { id } = await registry.open();

  assert.throws(() => registry.resume(id), { code: 'SESSION_BUSY' });

  await registry.stop();
});

test('failed activation leaves the tab in manual mode', async () => {
  const { registry, page } = fixture();
  const { id } = await registry.open();

  page.bringToFront = async () => {
    throw new Error('Activation failed');
  };

  await assert.rejects(registry.pause(id), /Activation failed/);

  assert.equal(registry.list()[0].mode, 'manual');

  await assert.rejects(
    registry.run(id, () => {}),
    { code: 'SESSION_MANUAL' },
  );

  await registry.stop();

  assert.equal(page.closed, false);
});
