import test from "node:test";
import assert from "node:assert/strict";
import { SessionLease } from "./session-lease.mjs";

test("exclusive ownership and manual takeover drain in-flight work", async () => {
  const lease = new SessionLease();
  const token = lease.acquire();
  assert.throws(() => lease.acquire(), /busy/);
  let finish;
  const running = lease.run(
    token,
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  assert.equal(lease.takeover().mode, "draining");
  await assert.rejects(
    lease.run(token, () => {}),
    /required/,
  );
  assert.throws(() => lease.acquire(), /busy/);
  finish();
  await running;
  assert.equal(lease.status().mode, "manual");
});

test("expired tokens cannot execute", async () => {
  let now = 0;
  const lease = new SessionLease(() => now);
  const token = lease.acquire(1000);
  now = 1001;
  await assert.rejects(
    lease.run(token, () => {}),
    /required/,
  );
  assert.equal(lease.status().mode, "manual");
});
