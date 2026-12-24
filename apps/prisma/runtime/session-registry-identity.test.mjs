import test from "node:test";
import assert from "node:assert/strict";
import { createSessionRegistry } from "./session-registry.mjs";

function fixture(overrides = {}) {
  let time = 1000;

  const pages = [];
  const registry = createSessionRegistry({
    context: {
      async newPage() {
        const page = {
          closed: false,
          _guid: "guid-" + pages.length,
          isClosed() {
            return this.closed;
          },
          url() {
            return "https://prisma.migos.club/app?token=secret#frag";
          },
          async bringToFront() {},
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
    maxSessions: 4,
    ...overrides,
  });

  return {
    registry,
    pages,
    advance: (ms) => {
      time += ms;
    },
  };
}

test("describe exposes sanitized identity, ownership, ttl and state", async () => {
  const { registry } = fixture();
  const { id, url, state, ttlMs, ownership, busy, lastActivityAt } =
    await registry.open();

  assert.equal(state, "idle");
  assert.equal(busy, false);
  assert.equal(ownership, "automation");
  assert.equal(ttlMs, 100);
  // Credentials/query/hash are stripped from the exposed URL.
  assert.equal(url, "https://prisma.migos.club/app");
  assert.equal(typeof lastActivityAt, "number");
  void id;
});

test("unavailable and expired sessions carry the SESSION_UNAVAILABLE code", async () => {
  const { registry, advance } = fixture();
  const { id } = await registry.open();
  // Unknown id.
  await assert.rejects(
    registry.run("missing", () => {}),
    (error) => error.code === "SESSION_UNAVAILABLE",
  );
  // Expired automation session.
  advance(101);
  await assert.rejects(
    registry.run(id, () => {}),
    (error) => error.code === "SESSION_UNAVAILABLE",
  );
});

test("concurrent operations carry the SESSION_BUSY code", async () => {
  const { registry } = fixture();
  const { id } = await registry.open();
  const running = registry.run(
    id,
    (_, signal) =>
      new Promise((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", resolve, { once: true });
      }),
  );

  await assert.rejects(
    registry.run(id, () => {}),
    (error) => error.code === "SESSION_BUSY",
  );
  await registry.close(id);
  await running;
});

test("ownership mode is surfaced after pause", async () => {
  const { registry } = fixture();
  const { id } = await registry.open();
  const described = await registry.pause(id);

  assert.equal(described.mode, "manual");
  assert.equal(described.ownership, "manual");
  await registry.resume(id);
  assert.equal(registry.list()[0].ownership, "automation");
});
