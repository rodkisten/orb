import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionDaemon } from './session-daemon.mjs';

function fixture(t) {
  let time = 0;
  const pages = [];

  const daemon = createSessionDaemon({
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
    ttlMs: 1000,
    maxSessions: 2,
    sweepMs: 100,
  });

  t.after(() => daemon.stop());

  return {
    daemon,
    pages,
    advance(ms) {
      time += ms;
    },
  };
}

test('retains page identity between requests', async (t) => {
  const { daemon, pages } = fixture(t);
  const { id } = await daemon.create();

  assert.equal(await daemon.run(id, (page) => page), pages[0]);

  assert.equal(await daemon.run(id, (page) => page), pages[0]);

  assert.equal(daemon.status(id).id, id);
});

test('reports capacity and active sessions', async (t) => {
  const { daemon } = fixture(t);

  await daemon.create();
  await daemon.create();

  assert.equal(daemon.health().sessions, 2);
  assert.equal(daemon.health().capacity, 2);

  await assert.rejects(daemon.create(), /capacity/);
});

test('sweeps expired sessions before allocation', async (t) => {
  const { daemon, pages, advance } = fixture(t);

  await daemon.create();
  await daemon.create();

  advance(1001);

  await daemon.create();

  assert.equal(pages[0].closed, true);
  assert.equal(pages[1].closed, true);
  assert.equal(daemon.list().length, 1);
});

test('takeover preserves the browser page', async (t) => {
  const { daemon, pages } = fixture(t);
  const { id } = await daemon.create();

  await daemon.takeover(id);

  assert.equal(pages[0].closed, false);
  assert.equal(daemon.list().length, 0);
});

test('shutdown is idempotent', async (t) => {
  const { daemon, pages } = fixture(t);

  await daemon.create();

  const first = daemon.stop();
  const second = daemon.stop();

  assert.equal(first, second);

  await first;

  assert.equal(pages[0].closed, true);

  await assert.rejects(daemon.create(), /stopping/);
});

test('rejects unknown sessions', async (t) => {
  const { daemon } = fixture(t);

  assert.throws(() => daemon.status('unknown'), /unavailable/);
});

test('close removes the session', async (t) => {
  const { daemon, pages } = fixture(t);
  const { id } = await daemon.create();

  assert.deepEqual(await daemon.close(id), { closed: true });

  assert.equal(pages[0].closed, true);
  assert.equal(daemon.list().length, 0);
});
