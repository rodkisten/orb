import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { OperationJournal } from "../src/mcp/operation-journal.ts";

const migration = readFileSync(
  new URL("../migrations/0013_development_operations.sql", import.meta.url),
  "utf8",
);

const repository = "rodkisten/orb";
const id = "operation-test";

const input = {
  repository,
  id,
  kind: "runner.pipeline",
  input: {
    task: "typecheck",
    sha: "a".repeat(40),
  },
};

function adapter(db) {
  return {
    prepare(sql) {
      const statement = db.prepare(sql);

      return {
        bind(...args) {
          return {
            async run() {
              const result = statement.run(...args);

              return {
                meta: {
                  changes: Number(result.changes),
                },
              };
            },

            async first() {
              return statement.get(...args) ?? null;
            },

            async all() {
              return {
                results: statement.all(...args),
              };
            },
          };
        },
      };
    },
  };
}

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "orb-operation-"));

  const filename = join(directory, "operations.sqlite");
  const connections = [];

  function open() {
    const db = new DatabaseSync(filename);

    connections.push(db);

    db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA busy_timeout=5000;
      PRAGMA foreign_keys=ON;
    `);

    db.exec(migration);

    return {
      db,
      journal: new OperationJournal(adapter(db)),
    };
  }

  t.after(() => {
    for (const db of connections) db.close();

    rmSync(directory, {
      recursive: true,
      force: true,
    });
  });

  return { ...open(), open };
}

async function running(journal) {
  const { row } = await journal.claim(input, 1000);
  const lease = await journal.acquire(row, 10000, 2000);

  assert.ok(lease);

  return {
    row: await journal.require(repository, id),
    lease,
  };
}

test("claims an operation exactly once", async (t) => {
  const { journal } = fixture(t);

  const first = await journal.claim(input);
  const second = await journal.claim(input);

  assert.equal(first.acquired, true);
  assert.equal(second.acquired, false);
  assert.equal(first.row.trace_id, second.row.trace_id);
});

test("canonical digest ignores object key ordering", async (t) => {
  const { journal } = fixture(t);

  await journal.claim(input);

  const result = await journal.claim({
    ...input,
    input: {
      sha: input.input.sha,
      task: input.input.task,
    },
  });

  assert.equal(result.acquired, false);
});

test("rejects changed input for the same identity", async (t) => {
  const { journal } = fixture(t);

  await journal.claim(input);

  await assert.rejects(
    journal.claim({
      ...input,
      input: { task: "test" },
    }),
    /OPERATION_IDEMPOTENCY_CONFLICT/,
  );
});

test("isolates repository namespaces", async (t) => {
  const { journal } = fixture(t);

  await journal.claim(input);

  const other = await journal.claim({
    ...input,
    repository: "rodkisten/jardim",
  });

  assert.equal(other.acquired, true);
});

test("normalizes repository identity", async (t) => {
  const { journal } = fixture(t);

  await journal.claim(input);

  const result = await journal.claim({
    ...input,
    repository: "Rodkisten/Orb",
  });

  assert.equal(result.acquired, false);
});

test("persists across database connections", async (t) => {
  const { journal, open } = fixture(t);

  const first = await journal.claim(input);
  const second = await open().journal.require(repository, id);

  assert.equal(first.row.digest, second.digest);
});

test("concurrent claims have one winner", async (t) => {
  const { journal, open } = fixture(t);

  const results = await Promise.all([
    journal.claim(input),
    open().journal.claim(input),
  ]);

  assert.equal(results.filter((result) => result.acquired).length, 1);
});

test("concurrent lease acquisition has one winner", async (t) => {
  const { journal, open } = fixture(t);

  const { row } = await journal.claim(input);

  const leases = await Promise.all([
    journal.acquire(row),
    open().journal.acquire(row),
  ]);

  assert.equal(leases.filter(Boolean).length, 1);
});

test("persists checkpoints and evidence", async (t) => {
  const { journal, open } = fixture(t);
  const { row, lease } = await running(journal);

  assert.equal(
    await journal.checkpoint(
      row,
      lease,
      { step: 2 },
      [{ jobId: "job-123" }],
      3000,
    ),
    true,
  );

  const persisted = await open().journal.require(repository, id);

  assert.equal(JSON.parse(persisted.checkpoint_json).step, 2);

  assert.equal(JSON.parse(persisted.evidence_json)[0].jobId, "job-123");
});

test("rejects stale checkpoint revisions", async (t) => {
  const { journal } = fixture(t);
  const { row, lease } = await running(journal);

  assert.equal(
    await journal.checkpoint(row, lease, { step: 1 }, [], 3000),
    true,
  );

  assert.equal(
    await journal.checkpoint(row, lease, { step: 2 }, [], 3001),
    false,
  );
});

test("rejects invalid fencing token", async (t) => {
  const { journal } = fixture(t);
  const { row, lease } = await running(journal);

  assert.equal(
    await journal.checkpoint(
      row,
      { ...lease, fence: lease.fence + 1 },
      { step: 2 },
      [],
      3000,
    ),
    false,
  );
});

test("rejects expired owner writes", async (t) => {
  const { journal } = fixture(t);
  const { row, lease } = await running(journal);

  assert.equal(
    await journal.checkpoint(row, lease, { step: 1 }, [], 12000),
    false,
  );
});

test("renews an active lease", async (t) => {
  const { journal } = fixture(t);
  const { row, lease } = await running(journal);

  const renewed = await journal.renew(row, lease, 10000, 3000);

  assert.equal(renewed.until, 13000);
  assert.equal(renewed.fence, lease.fence);
});

test("expired leases cannot renew", async (t) => {
  const { journal } = fixture(t);
  const { row, lease } = await running(journal);

  assert.equal(await journal.renew(row, lease, 10000, 12000), null);
});

test("success requires evidence", async (t) => {
  const { journal } = fixture(t);
  const { row, lease } = await running(journal);

  await assert.rejects(
    journal.finish(row, lease, { state: "succeeded" }, 3000),
    /OPERATION_EVIDENCE_REQUIRED/,
  );
});

test("persists confirmed success", async (t) => {
  const { journal } = fixture(t);
  const { row, lease } = await running(journal);

  assert.equal(
    await journal.finish(
      row,
      lease,
      {
        state: "succeeded",
        evidence: [{ jobId: "job-123", exitCode: 0 }],
      },
      3000,
    ),
    true,
  );

  const result = await journal.require(repository, id);

  assert.equal(result.state, "succeeded");
  assert.equal(result.lease_token, null);
});

test("pause is cooperative during execution", async (t) => {
  const { journal } = fixture(t);
  const { row, lease } = await running(journal);

  assert.equal(await journal.requestControl(row, "pause", 3000), true);

  const current = await journal.require(repository, id);

  assert.equal(current.state, "running");
  assert.equal(current.control, "pause");

  assert.equal(
    await journal.finish(current, lease, { state: "paused" }, 4000),
    true,
  );
});

test("cancel request cannot be replaced by pause", async (t) => {
  const { journal } = fixture(t);
  const { row } = await running(journal);

  await journal.requestControl(row, "cancel", 3000);

  const current = await journal.require(repository, id);

  assert.equal(await journal.requestControl(current, "pause", 4000), false);
});

test("pending cancellation prevents success finalization", async (t) => {
  const { journal } = fixture(t);
  const { row, lease } = await running(journal);

  await journal.requestControl(row, "cancel", 3000);

  const current = await journal.require(repository, id);

  assert.equal(
    await journal.finish(
      current,
      lease,
      {
        state: "succeeded",
        evidence: [{ exitCode: 0 }],
      },
      4000,
    ),
    false,
  );
});

test("queued operation can be cancelled safely", async (t) => {
  const { journal } = fixture(t);
  const { row } = await journal.claim(input);

  assert.equal(await journal.requestControl(row, "cancel"), true);

  const current = await journal.require(repository, id);

  assert.equal(current.state, "cancelled");
  assert.equal(await journal.acquire(current), null);
});

test("expired execution requires reconciliation", async (t) => {
  const { journal } = fixture(t);
  const { row } = await running(journal);

  assert.equal(await journal.recoverExpired(row, 12000), true);

  const current = await journal.require(repository, id);

  assert.equal(current.state, "blocked");
  assert.equal(current.outcome_confirmed, 0);
  assert.equal(current.retryable, 0);

  await assert.rejects(
    journal.requeue(current, "resume"),
    /OPERATION_RECONCILIATION_REQUIRED/,
  );
});

test("does not automatically reacquire expired executions", async (t) => {
  const { journal } = fixture(t);
  const { row } = await running(journal);

  assert.equal(await journal.acquire(row, 10000, 12000), null);
});

test("confirmed retryable failure can requeue", async (t) => {
  const { journal } = fixture(t);
  const { row, lease } = await running(journal);

  await journal.finish(
    row,
    lease,
    {
      state: "failed",
      retryable: true,
      error: { code: "SERVICE_UNAVAILABLE" },
    },
    3000,
  );

  const failed = await journal.require(repository, id);

  assert.equal(await journal.requeue(failed, "retry", 4000), true);

  const queued = await journal.require(repository, id);
  const nextLease = await journal.acquire(queued, 10000, 5000);

  assert.equal(nextLease.fence, lease.fence + 1);

  const current = await journal.require(repository, id);

  assert.equal(current.attempt, 2);
});

test("ambiguous failure cannot enable retry", async (t) => {
  const { journal } = fixture(t);
  const { row, lease } = await running(journal);

  await assert.rejects(
    journal.finish(
      row,
      lease,
      {
        state: "failed",
        outcomeConfirmed: false,
        retryable: true,
        error: { code: "AMBIGUOUS_OUTCOME" },
      },
      3000,
    ),
    /OPERATION_AMBIGUOUS_RETRY/,
  );
});

test("events are persisted atomically with revisions", async (t) => {
  const { journal } = fixture(t);
  const { row, lease } = await running(journal);

  await journal.checkpoint(row, lease, { step: 1 }, [], 3000);

  const result = await journal.events(repository, id);

  assert.deepEqual(
    result.events.map((event) => event.revision),
    [0, 1, 2],
  );

  assert.deepEqual(
    result.events.map((event) => event.event_type),
    ["created", "transition", "checkpoint"],
  );
});

test("events use stable cursor pagination", async (t) => {
  const { journal } = fixture(t);

  await running(journal);

  const first = await journal.events(repository, id, 0, 1);

  assert.equal(first.events.length, 1);
  assert.ok(first.nextCursor);

  const second = await journal.events(
    repository,
    id,
    Number(first.nextCursor),
    1,
  );

  assert.equal(second.events.length, 1);
  assert.equal(second.nextCursor, null);

  assert.ok(second.events[0].sequence > first.events[0].sequence);
});

test("persistent input metadata is redacted", async (t) => {
  const { journal } = fixture(t);

  const { row } = await journal.claim({
    ...input,
    input: {
      task: "test",
      token: "sensitive-test-value",
    },
  });

  assert.ok(!row.input_json.includes("sensitive-test-value"));
});
