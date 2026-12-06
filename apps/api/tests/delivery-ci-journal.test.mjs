import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { DeliveryJournal } from "../src/mcp/delivery-journal.ts";
import { DeliveryCiJournal } from "../src/mcp/delivery-ci-journal.ts";

const operationId = "delivery-ci-001";

const target = {
  repository: "rodkisten/orb",
  sha: "a".repeat(40),
  branch: "main",
  workflow: "ci.yml",
};

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());

  db.exec("PRAGMA foreign_keys=ON");

  for (const migration of [
    "0008_delivery_operations.sql",
    "0009_delivery_leases.sql",
    "0010_delivery_ci.sql",
  ]) {
    db.exec(
      readFileSync(
        new URL(`../migrations/${migration}`, import.meta.url),
        "utf8",
      ),
    );
  }

  const adapter = {
    prepare(sql) {
      const statement = db.prepare(sql);

      return {
        bind(...args) {
          return {
            async run() {
              return {
                meta: {
                  changes: Number(statement.run(...args).changes),
                },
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

  const delivery = new DeliveryJournal(adapter);
  const ci = new DeliveryCiJournal(adapter);

  async function publish() {
    let { row } = await delivery.claim(
      operationId,
      target.repository,
      "b".repeat(64),
    );

    row = await delivery.transition(row, "publishing");

    return delivery.transition(row, "published", target.sha);
  }

  return { db, delivery, ci, publish };
}

function success(overrides = {}) {
  return {
    state: "succeeded",
    evidence: {
      sha: target.sha,
      workflowId: 42,
      runId: 100,
      attempt: 1,
      url: "https://github.com/rodkisten/orb/actions/runs/100",
      status: "completed",
      conclusion: "success",
      ...overrides,
    },
  };
}

test("cannot bind CI before publication", async (t) => {
  const { ci } = fixture(t);

  await assert.rejects(
    ci.bind(operationId, target),
    /DELIVERY_CI_PUBLICATION_REQUIRED/,
  );
});

test("binds CI to the exact published commit", async (t) => {
  const { ci, publish } = fixture(t);
  await publish();

  const row = await ci.bind(operationId, target);

  assert.equal(row.commit_sha, target.sha);
  assert.equal(row.state, "pending");
  assert.equal(row.workflow, target.workflow);
});

test("binding is idempotent", async (t) => {
  const { ci, publish } = fixture(t);
  await publish();

  const first = await ci.bind(operationId, target);
  const second = await ci.bind(operationId, target);

  assert.deepEqual(first, second);
});

test("rejects changing the immutable target", async (t) => {
  const { ci, publish } = fixture(t);
  await publish();
  await ci.bind(operationId, target);

  for (const override of [
    { sha: "c".repeat(40) },
    { branch: "other" },
    { workflow: "deploy.yml" },
  ]) {
    await assert.rejects(
      ci.bind(operationId, { ...target, ...override }),
      /DELIVERY_CI_TARGET_CONFLICT/,
    );
  }
});

test("persists successful CI evidence", async (t) => {
  const { ci, publish } = fixture(t);
  await publish();

  const row = await ci.bind(operationId, target);
  const result = await ci.record(row, success());

  assert.equal(result.state, "succeeded");
  assert.equal(result.run_id, 100);
  assert.equal(result.workflow_id, 42);
  assert.equal(result.revision, 1);

  assert.deepEqual(JSON.parse(result.evidence_json), success().evidence);
});

test("rejects evidence for another commit", async (t) => {
  const { ci, publish } = fixture(t);
  await publish();

  const row = await ci.bind(operationId, target);

  await assert.rejects(
    ci.record(row, success({ sha: "c".repeat(40) })),
    /DELIVERY_CI_EVIDENCE_MISMATCH/,
  );
});

test("rejects contradictory success evidence", async (t) => {
  const { ci, publish } = fixture(t);
  await publish();

  const row = await ci.bind(operationId, target);

  await assert.rejects(
    ci.record(row, success({ conclusion: "failure" })),
    /DELIVERY_CI_EVIDENCE_MISMATCH/,
  );
});

test("rejects stale concurrent writes", async (t) => {
  const { ci, publish } = fixture(t);
  await publish();

  const row = await ci.bind(operationId, target);
  await ci.record(row, success());

  await assert.rejects(
    ci.record(row, success()),
    /DELIVERY_CI_CONCURRENT_UPDATE/,
  );
});

test("unavailable GitHub cannot erase evidence", async (t) => {
  const { ci, publish } = fixture(t);
  await publish();

  let row = await ci.bind(operationId, target);
  row = await ci.record(row, success());

  const result = await ci.record(row, {
    state: "unconfirmed",
  });

  assert.deepEqual(result, row);
});

test("rejects replacement workflow identity", async (t) => {
  const { ci, publish } = fixture(t);
  await publish();

  let row = await ci.bind(operationId, target);
  row = await ci.record(row, success());

  await assert.rejects(
    ci.record(
      row,
      success({
        workflowId: 43,
        runId: 101,
      }),
    ),
    /DELIVERY_CI_WORKFLOW_CONFLICT/,
  );
});

test("rejects evidence from older attempts", async (t) => {
  const { ci, publish } = fixture(t);
  await publish();

  let row = await ci.bind(operationId, target);
  row = await ci.record(row, success({ attempt: 2 }));

  await assert.rejects(
    ci.record(row, success({ attempt: 1 })),
    /DELIVERY_CI_STALE_EVIDENCE/,
  );
});

test("new attempt can supersede previous success", async (t) => {
  const { ci, publish } = fixture(t);
  await publish();

  let row = await ci.bind(operationId, target);
  row = await ci.record(row, success());

  const next = await ci.record(row, {
    state: "running",
    evidence: {
      ...success().evidence,
      attempt: 2,
      status: "in_progress",
      conclusion: null,
    },
  });

  assert.equal(next.state, "running");
  assert.equal(next.run_attempt, 2);
});
