import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSessionRegistry } from "../src/session-registry.mjs";

const repository = "rodkisten/orb";
const sha = "a".repeat(40);

function fixture(t, options = {}) {
  let time = 100000;

  const registry = openSessionRegistry(":memory:", {
    allowedRepositories: [repository],
    now: () => time,
    ...options,
  });

  t.after(() => registry.close());

  return {
    registry,
    advance: (ms) => {
      time += ms;
    },
    create: (extra = {}) => registry.create({ repository, sha, ...extra }),
  };
}

test("creates immutable session identity", (t) => {
  const { create } = fixture(t);
  const session = create();

  assert.equal(session.repository, repository);
  assert.equal(session.base_sha, sha);
  assert.equal(session.state, "creating");
  assert.equal(session.generation, 0);
  assert.match(session.id, /^[a-f0-9-]{36}$/);
});

test("rejects unauthorized repositories", (t) => {
  const { create } = fixture(t);

  assert.throws(
    () => create({ repository: "other/repo" }),
    /Repository not allowed/,
  );
});

test("rejects mutable revisions", (t) => {
  const { create } = fixture(t);

  assert.throws(() => create({ sha: "main" }), /Immutable base SHA/);
});

test("rejects invalid TTL", (t) => {
  const { create } = fixture(t);

  for (const ttlMs of [0, -1, 999, Infinity, 86400001]) {
    assert.throws(() => create({ ttlMs }), /Invalid session TTL/);
  }
});

test("bounds session capacity", (t) => {
  const { create } = fixture(t, { maxSessions: 1 });

  create();

  assert.throws(() => create(), /Session capacity exceeded/);
});

test("failed sessions retain capacity until cleanup", (t) => {
  const { registry, create } = fixture(t, {
    maxSessions: 1,
  });

  const { id } = create();

  registry.recoverInterrupted();

  assert.equal(registry.get(id).state, "failed");

  assert.throws(() => create(), /Session capacity exceeded/);

  registry.beginClose(id);
  registry.finishClose(id);

  assert.equal(create().state, "creating");
});

test("provisioned session becomes ready", (t) => {
  const { registry, create } = fixture(t);
  const { id } = create();

  assert.equal(registry.markReady(id).state, "ready");
});

test("only one command holds the lease", (t) => {
  const { registry, create } = fixture(t);
  const { id } = create();

  registry.markReady(id);

  const lease = registry.acquire(id);

  assert.equal(lease.session.state, "busy");

  assert.throws(() => registry.acquire(id), /Session unavailable or busy/);

  registry.release(id, lease.leaseId);

  assert.equal(registry.get(id).state, "ready");
});

test("stale lease cannot release a new command", (t) => {
  const { registry, create } = fixture(t);
  const { id } = create();

  registry.markReady(id);

  const first = registry.acquire(id);

  registry.release(id, first.leaseId);

  const second = registry.acquire(id);

  assert.throws(
    () => registry.release(id, first.leaseId),
    /Invalid session lease/,
  );

  assert.equal(registry.get(id).state, "busy");
  assert.equal(second.session.generation, 2);
});

test("completed command renews idle TTL", (t) => {
  const { registry, create, advance } = fixture(t);
  const { id } = create({ ttlMs: 1000 });

  registry.markReady(id);

  const lease = registry.acquire(id);

  advance(500);

  const session = registry.release(id, lease.leaseId);

  assert.equal(session.expires_at, 101500);
});

test("expired sessions cannot execute commands", (t) => {
  const { registry, create, advance } = fixture(t);
  const { id } = create({ ttlMs: 1000 });

  registry.markReady(id);

  advance(1001);

  assert.throws(() => registry.acquire(id), /Session unavailable or busy/);

  assert.equal(registry.expire().length, 1);
  assert.equal(registry.get(id).state, "expired");
});

test("busy sessions cannot expire or close", (t) => {
  const { registry, create, advance } = fixture(t);
  const { id } = create({ ttlMs: 1000 });

  registry.markReady(id);
  registry.acquire(id);

  advance(5000);

  assert.equal(registry.expire().length, 0);

  assert.throws(() => registry.beginClose(id), /Session cannot close/);
});

test("close is a two-phase operation", (t) => {
  const { registry, create } = fixture(t);
  const { id } = create();

  registry.markReady(id);

  assert.equal(registry.beginClose(id).state, "closing");

  assert.equal(registry.finishClose(id).state, "closed");

  assert.throws(() => registry.acquire(id), /Session unavailable or busy/);
});

test("interrupted sessions require recovery", (t) => {
  const { registry, create } = fixture(t);

  const first = create();
  const second = create();
  const third = create();

  registry.markReady(second.id);
  registry.acquire(second.id);
  registry.markReady(third.id);

  assert.equal(registry.recoverInterrupted().length, 2);

  assert.equal(registry.get(first.id).state, "failed");
  assert.equal(registry.get(second.id).state, "failed");
  assert.equal(registry.get(third.id).state, "ready");
});

test("session state survives database reopening", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "orb-session-registry-"));

  t.after(() =>
    rmSync(directory, {
      recursive: true,
      force: true,
    }),
  );

  const path = join(directory, "sessions.sqlite");

  const options = {
    allowedRepositories: [repository],
  };

  const first = openSessionRegistry(path, options);

  const { id } = first.create({ repository, sha });

  first.markReady(id);
  first.close();

  const second = openSessionRegistry(path, options);

  try {
    assert.equal(second.get(id).state, "ready");
    assert.equal(second.get(id).base_sha, sha);
  } finally {
    second.close();
  }
});

test("independent database connections respect leases", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "orb-session-concurrency-"));

  t.after(() =>
    rmSync(directory, {
      recursive: true,
      force: true,
    }),
  );

  const path = join(directory, "sessions.sqlite");

  const options = {
    allowedRepositories: [repository],
  };

  const first = openSessionRegistry(path, options);
  const second = openSessionRegistry(path, options);

  try {
    const { id } = first.create({ repository, sha });

    first.markReady(id);

    const lease = first.acquire(id);

    assert.throws(() => second.acquire(id), /Session unavailable or busy/);

    first.release(id, lease.leaseId);

    assert.equal(second.acquire(id).session.state, "busy");
  } finally {
    first.close();
    second.close();
  }
});
