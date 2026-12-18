import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionRegistry } from './session-registry.mjs';

function fixture() {
  let time = 0;
  const pages = [];
  const registry = createSessionRegistry({
    context: {
      async newPage() {
        const page = {
          closed: false,
          isClosed() {
            return this.closed;
          },
          async close() {
            this.closed = true;
          },
        };
        pages.push(page);
        return page;
      },
    },
    now: () => time,
    ttlMs: 100,
    maxSessions: 1,
  });
  return {
    registry,
    pages,
    advance: (ms) => {
      time += ms;
    },
  };
}

test('session retains the same page across operations', async () => {
  const { registry, pages } = fixture();
  const { id } = await registry.open();
  assert.equal(await registry.run(id, (page) => page), pages[0]);
  assert.equal(await registry.run(id, (page) => page), pages[0]);
  await registry.close(id);
  assert.equal(pages[0].closed, true);
});

test('capacity includes concurrent opens', async () => {
  const { registry } = fixture();
  const first = registry.open();
  await assert.rejects(registry.open(), /capacity/);
  await first;
  await registry.stop();
});

test('takeover preserves the page and invalidates the session', async () => {
  const { registry, pages } = fixture();
  const { id } = await registry.open();
  await registry.takeover(id);
  assert.equal(pages[0].closed, false);
  await assert.rejects(
    registry.run(id, () => {}),
    /unavailable/,
  );
});

test('expired sessions are closed by sweep', async () => {
  const { registry, pages, advance } = fixture();
  const { id } = await registry.open();
  advance(101);
  await assert.rejects(
    registry.run(id, () => {}),
    /unavailable/,
  );
  await registry.sweep();
  assert.equal(pages[0].closed, true);
});

test('concurrent operations are rejected and close drains work', async () => {
  const { registry, pages } = fixture();
  const { id } = await registry.open();
  const running = registry.run(
    id,
    (_, signal) =>
      new Promise((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener('abort', resolve, { once: true });
      }),
  );
  await assert.rejects(
    registry.run(id, () => {}),
    /busy/,
  );
  await registry.close(id);
  await running;
  assert.equal(pages[0].closed, true);
});
