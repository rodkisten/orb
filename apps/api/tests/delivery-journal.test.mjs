import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeliveryCoordinator } from "../src/mcp/delivery-coordinator.ts";
import { DeliveryJournal } from "../src/mcp/delivery-journal.ts";

const migration = readFileSync(
  new URL("../migrations/0008_delivery_operations.sql", import.meta.url),
  "utf8",
);

const repo = "rodkisten/orb";
const id = "delivery-test-001";
const digest = "a".repeat(64);
const sha = "b".repeat(40);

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
                meta: { changes: Number(result.changes) },
              };
            },
            async first() {
              return statement.get(...args) ?? null;
            },
          };
        },
      };
    },
  };
}

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), "orb-delivery-"));
  const filename = join(directory, "delivery.sqlite");
  const databases = [];

  function open() {
    const db = new DatabaseSync(filename);
    databases.push(db);
    db.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;");
    db.exec(migration);
    const columns = db.prepare("PRAGMA table_info(delivery_operations)").all();

    if (!columns.some((column) => column.name === "lease_token")) {
      db.exec(
        readFileSync(
          new URL("../migrations/0009_delivery_leases.sql", import.meta.url),
          "utf8",
        ),
      );
    }

    return {
      db,
      journal: new DeliveryJournal(adapter(db)),
    };
  }

  t.after(() => {
    for (const db of databases) db.close();
    rmSync(directory, { recursive: true, force: true });
  });

  return { ...open(), open };
}

test("claims a delivery exactly once", async (t) => {
  const { journal } = fixture(t);
  const first = await journal.claim(id, repo, digest);
  const second = await journal.claim(id, repo, digest);

  assert.equal(first.acquired, true);
  assert.equal(second.acquired, false);
  assert.equal(second.row.state, "queued");
  assert.equal(second.row.revision, 0);
});

test("rejects reuse with a different digest", async (t) => {
  const { journal } = fixture(t);
  await journal.claim(id, repo, digest);

  await assert.rejects(
    journal.claim(id, repo, "c".repeat(64)),
    /DELIVERY_OPERATION_CONFLICT/,
  );
});

test("repository scope isolates operation keys", async (t) => {
  const { journal } = fixture(t);
  await journal.claim(id, repo, digest);

  const other = await journal.claim(id, "rodkisten/jardim", digest);

  assert.equal(other.acquired, true);
  assert.equal(await journal.get(id, "rodkisten/unknown"), null);
});

test("repository identity is case insensitive", async (t) => {
  const { journal } = fixture(t);
  await journal.claim(id, repo, digest);
  const second = await journal.claim(id, "RODKISTEN/ORB", digest);

  assert.equal(second.acquired, false);
  assert.equal(second.row.repository, repo);
});

test("persists publication across database connections", async (t) => {
  const { journal, open } = fixture(t);

  let { row } = await journal.claim(id, repo, digest);
  row = await journal.transition(row, "publishing");
  row = await journal.transition(row, "published", sha);

  const reopened = open().journal;
  const recovered = await reopened.get(id, repo);

  assert.equal(recovered.state, "published");
  assert.equal(recovered.commit_sha, sha);
  assert.equal(recovered.revision, 2);
});

test("rejects stale concurrent state transitions", async (t) => {
  const { journal, open } = fixture(t);
  const { row } = await journal.claim(id, repo, digest);

  const second = open().journal;
  const stale = await second.get(id, repo);

  await journal.transition(row, "publishing");

  await assert.rejects(
    second.transition(stale, "canceled"),
    /DELIVERY_CONCURRENT_UPDATE/,
  );
});

test("concurrent claims produce a single acquisition", async (t) => {
  const { journal, open } = fixture(t);
  const second = open().journal;

  const results = await Promise.all([
    journal.claim(id, repo, digest),
    second.claim(id, repo, digest),
  ]);

  assert.equal(results.filter((result) => result.acquired).length, 1);
});

test("publication requires an immutable SHA", async (t) => {
  const { journal } = fixture(t);
  const { row } = await journal.claim(id, repo, digest);
  const publishing = await journal.transition(row, "publishing");

  await assert.rejects(
    journal.transition(publishing, "published"),
    /DELIVERY_SHA_REQUIRED/,
  );

  await assert.rejects(
    journal.transition(publishing, "published", "main"),
    /DELIVERY_INVALID_SHA/,
  );
});

test("cannot replace a published commit SHA", async (t) => {
  const { journal } = fixture(t);
  let { row } = await journal.claim(id, repo, digest);

  row = await journal.transition(row, "publishing");
  row = await journal.transition(row, "published", sha);

  await assert.rejects(
    journal.transition(row, "ci_pending", "d".repeat(40)),
    /DELIVERY_SHA_CONFLICT/,
  );

  assert.equal((await journal.get(id, repo)).commit_sha, sha);
});

test("database rejects unknown states and missing publication SHA", async (t) => {
  const { db, journal } = fixture(t);
  await journal.claim(id, repo, digest);

  assert.throws(() => {
    db.prepare("UPDATE delivery_operations SET state='unknown'").run();
  });

  assert.throws(() => {
    db.prepare("UPDATE delivery_operations SET state='published'").run();
  });
});

test("terminal delivery cannot be restarted", async (t) => {
  const { journal } = fixture(t);
  const { row } = await journal.claim(id, repo, digest);
  const canceled = await journal.transition(row, "canceled");

  await assert.rejects(
    journal.transition(canceled, "publishing"),
    /DELIVERY_INVALID_TRANSITION/,
  );
});

async function publishing(journal) {
  const { row } = await journal.claim(id, repo, digest);
  return journal.transition(row, "publishing");
}

test("only one connection acquires the publication lease", async (t) => {
  const { journal, open } = fixture(t);
  const row = await publishing(journal);
  const other = open().journal;

  const results = await Promise.all([
    journal.acquireLease(row),
    other.acquireLease(row),
  ]);

  assert.equal(results.filter(Boolean).length, 1);
});

test("expired lease can be recovered", async (t) => {
  const { journal } = fixture(t);
  const row = await publishing(journal);

  const first = await journal.acquireLease(row, 1000, 10000);

  assert.ok(first);
  assert.equal(await journal.acquireLease(row, 1000, 10999), null);

  const second = await journal.acquireLease(row, 1000, 11000);

  assert.ok(second);
  assert.notEqual(first.token, second.token);
  assert.equal(await journal.releaseLease(row, first.token), false);
  assert.equal(await journal.releaseLease(row, second.token), true);
});

test("active lease prevents unauthorized state transition", async (t) => {
  const { journal } = fixture(t);
  const row = await publishing(journal);
  const lease = await journal.acquireLease(row);

  await assert.rejects(
    journal.transition(row, "published", sha),
    /DELIVERY_CONCURRENT_UPDATE/,
  );

  const result = await journal.transition(row, "published", sha, lease.token);

  assert.equal(result.state, "published");
  assert.equal(result.commit_sha, sha);
  assert.equal(Object.hasOwn(result, "lease_token"), false);

  await journal.releaseLease(result, lease.token);
});

test("expired owner cannot finalize publication", async (t) => {
  const { journal } = fixture(t);
  const row = await publishing(journal);

  const expired = await journal.acquireLease(row, 1000, Date.now() - 5000);

  await assert.rejects(
    journal.transition(row, "published", sha, expired.token),
    /DELIVERY_CONCURRENT_UPDATE/,
  );

  const current = await journal.acquireLease(row);

  await assert.rejects(
    journal.transition(row, "published", sha, expired.token),
    /DELIVERY_CONCURRENT_UPDATE/,
  );

  assert.equal(
    (await journal.transition(row, "published", sha, current.token)).state,
    "published",
  );
});

const input = {
  repository: repo,
  id: "12345678-1234-4234-8234-123456789012",
  fingerprint: "c".repeat(64),
  message: "feat: delivery integration",
  operationId: id,
};

function publication(value) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          operationId: id,
          ...value,
        }),
      },
    ],
  };
}

test("coordinator resumes pending publication without losing identity", async (t) => {
  const { journal, open } = fixture(t);

  const first = new DeliveryCoordinator(journal, async () =>
    publication({
      code: "ORB_QUALITY_GATE_PENDING",
      resumePrepared: true,
      commitSha: sha,
    }),
  );

  const pending = await first.advance(input);

  assert.equal(pending.delivery.state, "publishing");
  assert.equal(pending.delivery.commit_sha, null);
  assert.equal(pending.resumeRequired, true);

  const second = new DeliveryCoordinator(open().journal, async () =>
    publication({ sha, resumed: true }),
  );

  const done = await second.advance(input);

  assert.equal(done.delivery.state, "published");
  assert.equal(done.delivery.commit_sha, sha);
  assert.equal(done.resumeRequired, false);
});

test("coordinator serializes concurrent publication attempts", async (t) => {
  const { journal, open } = fixture(t);

  let release;
  let entered;

  const blocked = new Promise((resolve) => {
    release = resolve;
  });

  const started = new Promise((resolve) => {
    entered = resolve;
  });

  let calls = 0;

  const first = new DeliveryCoordinator(journal, async () => {
    calls++;
    entered();
    await blocked;
    return publication({ sha });
  });

  const second = new DeliveryCoordinator(open().journal, async () => {
    calls++;
    return publication({ sha });
  });

  const running = first.advance(input);

  try {
    await started;

    const busy = await second.advance(input);

    assert.equal(busy.outcome, "publication_busy");
    assert.equal(busy.resumeRequired, true);
    assert.equal(calls, 1);
  } finally {
    release();
  }

  const result = await running;
  assert.equal(result.delivery.state, "published");

  await second.advance(input);
  assert.equal(calls, 1);
});

test("coordinator releases lease after transport failure", async (t) => {
  const { journal } = fixture(t);

  const broken = new DeliveryCoordinator(journal, async () => {
    throw new Error("transport failure");
  });

  const uncertain = await broken.advance(input);

  assert.equal(uncertain.delivery.state, "publishing");
  assert.equal(uncertain.resumeRequired, true);

  const recovered = new DeliveryCoordinator(journal, async () =>
    publication({ sha, recovered: true }),
  );

  assert.equal((await recovered.advance(input)).delivery.state, "published");
});
