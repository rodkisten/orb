import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { openSessionRegistry } from "../src/session-registry.mjs";

import { openSessionCheckpoints } from "../src/session-checkpoints.mjs";

import { createSessionManager } from "../src/session-manager.mjs";

const repository = "rodkisten/orb";
const sha = "a".repeat(40);

function patch(value = "hello") {
  return Buffer.from(
    [
      "diff --git a/example.txt b/example.txt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/example.txt",
      "@@ -0,0 +1 @@",
      `+${value}`,
      "",
    ].join("\n"),
  );
}

function transport(payload) {
  return {
    payload,
    sha256: createHash("sha256").update(payload).digest("hex"),
  };
}

function success(payload = patch()) {
  return {
    status: "succeeded",
    exitCode: 0,
    cleanupConfirmed: true,
    sessionCheckpoint: transport(payload),
  };
}

function fixture(t, overrides = {}) {
  let time = 100000;

  const registry = openSessionRegistry(":memory:", {
    allowedRepositories: [repository],
    now: () => time,
  });

  const checkpoints = openSessionCheckpoints(":memory:");

  const calls = [];

  const manager = createSessionManager({
    registry,
    checkpoints,
    allowedRepositories: [repository],
    ensureImage: async (...args) => {
      calls.push(["prepare", ...args]);
    },
    execute: async (input, options) => {
      calls.push(["execute", input, options]);
      return success();
    },
    ...overrides,
  });

  t.after(() => {
    manager.stop();
    checkpoints.close();
    registry.close();
  });

  const create = (extra = {}) =>
    manager.create({
      repository,
      sha,
      ...extra,
    });

  return {
    manager,
    registry,
    checkpoints,
    calls,
    create,
    advance: (ms) => {
      time += ms;
    },
  };
}

test("creates ready session without exposing lease identity", (t) => {
  const f = fixture(t);
  const session = f.create();

  assert.equal(session.state, "ready");
  assert.equal(session.checkpointGeneration, 0);
  assert.equal("lease_id" in session, false);
});

test("rejects unauthorized repository", (t) => {
  const f = fixture(t);

  assert.throws(
    () => f.create({ repository: "foreign/repo" }),
    /Repository not allowed/,
  );
});

test("prepares immutable image before execution", async (t) => {
  const f = fixture(t);
  const session = f.create();

  await f.manager.run(session.id, ["node", "--version"]);

  assert.equal(f.calls[0][0], "prepare");
  assert.equal(f.calls[0][1], repository);
  assert.equal(f.calls[0][2], sha);
  assert.equal(f.calls[1][0], "execute");
});

test("first command receives empty checkpoint", async (t) => {
  const f = fixture(t);
  const session = f.create();

  await f.manager.run(session.id, ["node", "--version"]);

  assert.equal(f.calls[1][2].sessionCheckpoint.length, 0);
});

test("sequential commands restore previous checkpoint", async (t) => {
  const f = fixture(t);
  const session = f.create();

  await f.manager.run(session.id, ["node", "--version"]);

  const result = await f.manager.run(session.id, ["pnpm", "typecheck"]);

  assert.deepEqual(f.calls[3][2].sessionCheckpoint, patch());

  assert.equal(result.checkpointGeneration, 2);
  assert.equal(f.manager.get(session.id).state, "ready");
});

test("execution results omit raw checkpoint payload", async (t) => {
  const f = fixture(t);
  const session = f.create();

  const result = await f.manager.run(session.id, ["node", "--version"]);

  assert.equal("sessionCheckpoint" in result, false);
  assert.equal(result.checkpoint.generation, 1);
});

test("failed command preserves previous checkpoint", async (t) => {
  let count = 0;

  const f = fixture(t, {
    execute: async () =>
      ++count === 1
        ? success()
        : {
            status: "failed",
            exitCode: 17,
            cleanupConfirmed: true,
          },
  });

  const session = f.create();

  await f.manager.run(session.id, ["node", "--version"]);

  const result = await f.manager.run(session.id, ["pnpm", "test"]);

  assert.equal(result.status, "failed");
  assert.equal(result.checkpointGeneration, 1);
  assert.deepEqual(f.manager.read(session.id).payload, patch());
  assert.equal(f.manager.get(session.id).state, "ready");
});

test("unconfirmed cleanup quarantines session", async (t) => {
  const f = fixture(t, {
    execute: async () => ({
      ...success(),
      cleanupConfirmed: false,
    }),
  });

  const session = f.create();

  const result = await f.manager.run(session.id, ["node", "--version"]);

  assert.equal(result.status, "failed");
  assert.equal(result.reason, "session_cleanup_unconfirmed");
  assert.equal(f.manager.get(session.id).state, "failed");
  assert.equal(f.checkpoints.head(session.id), 0);
});

test("preparation failure releases session lease", async (t) => {
  const f = fixture(t, {
    ensureImage: async () => {
      throw new Error("Preparation failed");
    },
  });

  const session = f.create();

  await assert.rejects(
    f.manager.run(session.id, ["node", "--version"]),
    /Preparation failed/,
  );

  assert.equal(f.manager.get(session.id).state, "ready");
});

test("executor exception quarantines session", async (t) => {
  const f = fixture(t, {
    execute: async () => {
      throw new Error("Executor failed");
    },
  });

  const session = f.create();

  await assert.rejects(
    f.manager.run(session.id, ["node", "--version"]),
    /Executor failed/,
  );

  assert.equal(f.manager.get(session.id).state, "failed");
});

test("invalid executor checksum is not published", async (t) => {
  const f = fixture(t, {
    execute: async () => ({
      ...success(),
      sessionCheckpoint: {
        payload: patch(),
        sha256: "0".repeat(64),
      },
    }),
  });

  const session = f.create();

  await assert.rejects(
    f.manager.run(session.id, ["node", "--version"]),
    /Invalid executor checkpoint/,
  );

  assert.equal(f.checkpoints.head(session.id), 0);
  assert.equal(f.manager.get(session.id).state, "ready");
});

test("session leases prevent overlapping commands", async (t) => {
  let finish;

  const f = fixture(t, {
    execute: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });

  const session = f.create();

  const pending = f.manager.run(session.id, ["node", "--version"]);

  try {
    await assert.rejects(
      f.manager.run(session.id, ["pnpm", "test"]),
      /Session unavailable or busy/,
    );
  } finally {
    finish(success());
    await pending;
  }
});

test("global session concurrency is bounded", async (t) => {
  let finish;

  const f = fixture(t, {
    maxConcurrent: 1,
    execute: () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  });

  const first = f.create();
  const second = f.create();

  const pending = f.manager.run(first.id, ["node", "--version"]);

  try {
    await assert.rejects(
      f.manager.run(second.id, ["node", "--version"]),
      /Session execution capacity reached/,
    );
  } finally {
    finish(success());
    await pending;
  }
});

test("cancel aborts execution without advancing checkpoint", async (t) => {
  const f = fixture(t, {
    execute: async (_, { signal }) => {
      if (!signal.aborted)
        await new Promise((resolve) =>
          signal.addEventListener("abort", resolve, {
            once: true,
          }),
        );

      return {
        status: "canceled",
        cleanupConfirmed: true,
      };
    },
  });

  const session = f.create();

  const pending = f.manager.run(session.id, ["node", "--version"]);

  await new Promise(setImmediate);

  assert.equal(f.manager.cancel(session.id), true);

  const result = await pending;

  assert.equal(result.status, "canceled");
  assert.equal(f.checkpoints.head(session.id), 0);
  assert.equal(f.manager.get(session.id).state, "ready");
});

test("rollback creates new checkpoint generation", async (t) => {
  let count = 0;

  const f = fixture(t, {
    execute: async () => success(patch(String(++count))),
  });

  const session = f.create();

  await f.manager.run(session.id, ["node", "--version"]);
  await f.manager.run(session.id, ["node", "--version"]);

  const result = await f.manager.rollback(session.id, 1);

  assert.equal(result.generation, 3);

  assert.deepEqual(f.manager.read(session.id).payload, patch("1"));
});

test("history contains metadata without payload", async (t) => {
  const f = fixture(t);
  const session = f.create();

  await f.manager.run(session.id, ["node", "--version"]);

  assert.equal("payload" in f.manager.history(session.id)[0], false);
});

test("close removes checkpoint history", async (t) => {
  const f = fixture(t);
  const session = f.create();

  await f.manager.run(session.id, ["node", "--version"]);

  const result = f.manager.close(session.id);

  assert.equal(result.state, "closed");
  assert.deepEqual(f.manager.history(session.id), []);
});

test("collector removes expired sessions", async (t) => {
  const f = fixture(t);
  const session = f.create({ ttlMs: 1000 });

  await f.manager.run(session.id, ["node", "--version"]);

  f.advance(1001);

  const result = f.manager.collect();

  assert.deepEqual(result.closed, [session.id]);
  assert.equal(f.manager.get(session.id).state, "closed");
  assert.equal(result.storage.bytes, 0);
});

test("stopped manager rejects new sessions", (t) => {
  const f = fixture(t);

  f.manager.stop();

  assert.throws(() => f.create(), /Session manager stopping/);
});

test("stale lease cannot quarantine a session", (t) => {
  const f = fixture(t);
  const session = f.create();

  const first = f.registry.acquire(session.id);

  f.registry.release(session.id, first.leaseId);

  const second = f.registry.acquire(session.id);

  assert.throws(
    () => f.registry.failLease(session.id, first.leaseId),
    /Invalid session lease/,
  );

  assert.equal(f.registry.get(session.id).state, "busy");

  f.registry.release(session.id, second.leaseId);
});
