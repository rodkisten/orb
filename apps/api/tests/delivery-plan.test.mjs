import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import {
  DeliveryPlanStore,
  publicationInput,
  deliveryPlanSchema,
} from "../src/mcp/delivery-plan.ts";
import { DeliveryJournal } from "../src/mcp/delivery-journal.ts";
import { DeliveryCiJournal } from "../src/mcp/delivery-ci-journal.ts";
import { advanceDeliveryCi } from "../src/mcp/delivery-progress.ts";

const plan = {
  repository: "rodkisten/orb",
  operationId: "delivery-plan-001",
  id: "00000000-0000-4000-8000-000000000001",
  fingerprint: "a".repeat(64),
  message: "feat: persistent delivery",
  ci: {
    branch: "main",
    workflow: "ci.yml",
  },
};

const sha = "b".repeat(40);

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());

  for (const migration of [
    "0008_delivery_operations.sql",
    "0009_delivery_leases.sql",
    "0010_delivery_ci.sql",
    "0011_delivery_plan.sql",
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

  const plans = new DeliveryPlanStore(adapter);
  const journal = new DeliveryJournal(adapter);
  const ci = new DeliveryCiJournal(adapter);

  async function publish() {
    await plans.save(plan);
    let row = await journal.get(plan.operationId, plan.repository);
    row = await journal.transition(row, "publishing");
    return journal.transition(row, "published", sha);
  }

  return { db, plans, journal, ci, publish };
}

function githubRead(status = "completed", conclusion = "success") {
  return async (path) => {
    if (!path.includes("/runs?")) {
      return { id: 42, path: ".github/workflows/ci.yml" };
    }

    return {
      total_count: 1,
      workflow_runs: [
        {
          id: 100,
          workflow_id: 42,
          run_attempt: 1,
          head_sha: sha,
          head_branch: "main",
          event: "push",
          status,
          conclusion,
          created_at: "2026-12-06T10:00:00Z",
          head_repository: { full_name: plan.repository },
        },
      ],
    };
  };
}

test("persists the plan before publication", async (t) => {
  const { plans, journal } = fixture(t);
  await plans.save(plan);

  const row = await journal.get(plan.operationId, plan.repository);

  assert.equal(row.state, "queued");
  assert.deepEqual(await plans.get(plan.repository, plan.operationId), {
    ...plan,
    allowDefaultBranch: false,
    deployment: { mode: "ci-only" },
  });
});

test("plan retries are idempotent", async (t) => {
  const { plans } = fixture(t);
  assert.deepEqual(await plans.save(plan), await plans.save(plan));
});

test("cannot change the original CI policy", async (t) => {
  const { plans } = fixture(t);
  await plans.save(plan);

  await assert.rejects(
    plans.save({
      ...plan,
      ci: { ...plan.ci, workflow: "deploy.yml" },
    }),
    /DELIVERY_PLAN_CONFLICT/,
  );
});

test("cannot change publication inputs", async (t) => {
  const { plans } = fixture(t);
  await plans.save(plan);

  await assert.rejects(
    plans.save({ ...plan, message: "different" }),
    /DELIVERY_PLAN_CONFLICT/,
  );
});

test("CI policy is required for new deliveries", () => {
  assert.equal(
    deliveryPlanSchema.safeParse(publicationInput(plan)).success,
    false,
  );
});

test("publication handler receives no CI overrides", () => {
  assert.equal(Object.hasOwn(publicationInput(plan), "ci"), false);
});

test("lease is cleared atomically on publication", async (t) => {
  const { plans, journal, db } = fixture(t);
  await plans.save(plan);

  let row = await journal.get(plan.operationId, plan.repository);
  row = await journal.transition(row, "publishing");

  const lease = await journal.acquireLease(row);

  row = await journal.transition(row, "published", sha, lease.token);

  const stored = db
    .prepare("SELECT lease_token,lease_until FROM delivery_operations")
    .get();

  assert.equal(stored.lease_token, null);
  assert.equal(stored.lease_until, null);

  row = await journal.transition(row, "ci_pending");
  assert.equal(row.state, "ci_pending");
});

test("confirmed CI advances the delivery", async (t) => {
  const { journal, ci, publish } = fixture(t);
  await publish();

  const result = await advanceDeliveryCi(journal, ci, plan, githubRead());

  assert.equal(result.delivery.state, "ci_succeeded");
  assert.equal(result.evidence.run_id, 100);
});

test("running CI never completes delivery", async (t) => {
  const { journal, ci, publish } = fixture(t);
  await publish();

  const result = await advanceDeliveryCi(
    journal,
    ci,
    plan,
    githubRead("in_progress", null),
  );

  assert.equal(result.delivery.state, "ci_running");
});

test("failed CI fails the delivery", async (t) => {
  const { journal, ci, publish } = fixture(t);
  await publish();

  const result = await advanceDeliveryCi(
    journal,
    ci,
    plan,
    githubRead("completed", "failure"),
  );

  assert.equal(result.delivery.state, "failed");
});

test("unavailable CI remains resumable", async (t) => {
  const { journal, ci, publish } = fixture(t);
  await publish();

  const result = await advanceDeliveryCi(journal, ci, plan, async () => {
    throw new Error("unavailable");
  });

  assert.equal(result.delivery.state, "ci_pending");
  assert.equal(result.observation.state, "unconfirmed");
});
