import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openSessionCheckpoints } from "../src/session-checkpoints.mjs";

const sessionId = "12345678-1234-1234-1234-123456789abc";

const otherId = "12345678-1234-1234-1234-123456789abd";

const baseSha = "a".repeat(40);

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

function fixture(t, options = {}) {
  const store = openSessionCheckpoints(":memory:", options);

  t.after(() => store.close());

  return {
    store,
    publish: (extra = {}) =>
      store.publish({
        sessionId,
        baseSha,
        expectedGeneration: store.head(sessionId),
        payload: patch(),
        ...extra,
      }),
  };
}

test("new sessions start at generation zero", (t) => {
  const { store } = fixture(t);

  assert.equal(store.head(sessionId), 0);
  assert.equal(store.read(sessionId), null);
  assert.deepEqual(store.history(sessionId), []);
});

test("publishes a verified immutable checkpoint", async (t) => {
  const { store, publish } = fixture(t);

  const result = await publish();

  assert.equal(result.generation, 1);
  assert.equal(result.baseSha, baseSha);
  assert.equal(result.bytes, patch().length);

  assert.equal(
    result.sha256,
    createHash("sha256").update(patch()).digest("hex"),
  );

  assert.deepEqual(store.read(sessionId).payload, patch());
});

test("accepts empty checkpoints", async (t) => {
  const { store, publish } = fixture(t);

  await publish({ payload: Buffer.alloc(0) });

  assert.equal(store.read(sessionId).bytes, 0);
});

test("rejects stale generations", async (t) => {
  const { store, publish } = fixture(t);

  await publish();

  await assert.rejects(
    publish({ expectedGeneration: 0 }),
    /Checkpoint generation conflict/,
  );

  assert.equal(store.head(sessionId), 1);
});

test("concurrent publications cannot overwrite each other", async (t) => {
  const { store, publish } = fixture(t);

  const results = await Promise.allSettled([
    publish({ expectedGeneration: 0 }),
    publish({ expectedGeneration: 0 }),
  ]);

  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);

  assert.equal(store.head(sessionId), 1);
});

test("rejects invalid session identity", async (t) => {
  const { store } = fixture(t);

  await assert.rejects(
    store.publish({
      sessionId: "../invalid",
      baseSha,
      expectedGeneration: 0,
      payload: patch(),
    }),
    /Invalid session identity/,
  );
});

test("rejects mutable revisions", async (t) => {
  const { publish } = fixture(t);

  await assert.rejects(
    publish({ baseSha: "main" }),
    /Immutable base SHA required/,
  );
});

test("prevents changing the session base revision", async (t) => {
  const { store, publish } = fixture(t);

  await publish();

  await assert.rejects(
    publish({ baseSha: "b".repeat(40) }),
    /Checkpoint base SHA mismatch/,
  );

  assert.equal(store.head(sessionId), 1);
});

test("rejects oversized checkpoints", async (t) => {
  const { store, publish } = fixture(t, {
    maxBytes: 128,
  });

  await assert.rejects(
    publish({ payload: Buffer.alloc(129) }),
    /Checkpoint size limit exceeded/,
  );

  assert.equal(store.head(sessionId), 0);
});

test("rejects malformed patches before publication", async (t) => {
  const { store, publish } = fixture(t);

  await assert.rejects(
    publish({ payload: Buffer.from("invalid patch") }),
    /Invalid Git patch/,
  );

  assert.equal(store.head(sessionId), 0);
});

test("retains only the configured checkpoint history", async (t) => {
  const { store, publish } = fixture(t, {
    retention: 2,
  });

  await publish();
  await publish({ payload: patch("second") });
  await publish({ payload: patch("third") });

  assert.deepEqual(
    store.history(sessionId).map((row) => row.generation),
    [3, 2],
  );

  assert.equal(store.read(sessionId, 1), null);
});

test("history does not expose patch payloads", async (t) => {
  const { store, publish } = fixture(t);

  await publish();

  assert.equal("payload" in store.history(sessionId)[0], false);
});

test("rollback creates a new monotonic generation", async (t) => {
  const { store, publish } = fixture(t);

  await publish();
  await publish({ payload: patch("second") });

  const result = await store.rollback({
    sessionId,
    generation: 1,
    expectedGeneration: 2,
  });

  assert.equal(result.generation, 3);

  assert.deepEqual(store.read(sessionId).payload, patch());
});

test("global storage budget is enforced atomically", async (t) => {
  const limit = patch().length;

  const { store, publish } = fixture(t, {
    maxBytes: limit,
    maxTotalBytes: limit,
  });

  await publish();

  await assert.rejects(
    store.publish({
      sessionId: otherId,
      baseSha,
      expectedGeneration: 0,
      payload: patch(),
    }),
    /Checkpoint storage budget exceeded/,
  );

  assert.equal(store.head(otherId), 0);
  assert.equal(store.usage().bytes, limit);
});

test("retention releases logical storage capacity", async (t) => {
  const limit = patch().length;

  const { store, publish } = fixture(t, {
    retention: 1,
    maxBytes: limit,
    maxTotalBytes: limit,
  });

  await publish();
  await publish();

  assert.equal(store.head(sessionId), 2);
  assert.equal(store.usage().bytes, limit);
});

test("removal deletes only the selected session", async (t) => {
  const { store, publish } = fixture(t);

  await publish();

  await store.publish({
    sessionId: otherId,
    baseSha,
    expectedGeneration: 0,
    payload: patch(),
  });

  assert.equal(store.remove(sessionId), true);
  assert.equal(store.head(sessionId), 0);
  assert.deepEqual(store.history(sessionId), []);
  assert.equal(store.head(otherId), 1);
});

test("checkpoints survive reopening and detect corruption", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "orb-checkpoints-"));

  t.after(() =>
    rmSync(directory, {
      recursive: true,
      force: true,
    }),
  );

  const path = join(directory, "checkpoints.sqlite");

  const first = openSessionCheckpoints(path);

  await first.publish({
    sessionId,
    baseSha,
    expectedGeneration: 0,
    payload: patch(),
  });

  first.close();

  const second = openSessionCheckpoints(path);

  try {
    assert.deepEqual(second.read(sessionId).payload, patch());

    const db = new DatabaseSync(path);

    try {
      db.prepare(
        `
        UPDATE session_checkpoints
        SET sha256 = ?
        WHERE session_id = ?
      `,
      ).run("0".repeat(64), sessionId);
    } finally {
      db.close();
    }

    assert.throws(
      () => second.read(sessionId),
      /Checkpoint integrity mismatch/,
    );
  } finally {
    second.close();
  }
});
