import test from "node:test";
import assert from "node:assert/strict";
import { advanceDeployment } from "../src/mcp/delivery-deployment-progress.ts";

const sha = "a".repeat(40);

function fixture(state = "ci_succeeded") {
  let row = {
    id: "delivery-test",
    repository: "rodkisten/orb",
    commit_sha: sha,
    revision: 0,
    state,
  };

  const transitions = [];

  const journal = {
    get: async () => row,
    transition: async (current, next) => {
      assert.equal(current.revision, row.revision);
      transitions.push(next);
      row = {
        ...row,
        state: next,
        revision: row.revision + 1,
      };
      return row;
    },
  };

  const ci = {
    get: async () => ({
      repository: row.repository,
      operation_id: row.id,
      commit_sha: sha,
      state: "succeeded",
      workflow_id: 10,
      run_id: 20,
      run_attempt: 1,
      revision: 0,
    }),
  };

  const plan = {
    repository: row.repository,
    operationId: row.id,
    ci: { branch: "main", workflow: "ci.yml" },
    deployment: { mode: "ci-only" },
  };

  const deps = {
    github: async () => {
      throw new Error("Unavailable");
    },
    artifact: async () => {
      throw new Error("Unexpected artifact");
    },
    runtime: async () => {
      throw new Error("Unexpected runtime");
    },
  };

  return { journal, ci, plan, deps, transitions };
}

test("CI-only policy finishes after confirmed CI", async () => {
  const f = fixture();
  const result = await advanceDeployment(null, f.journal, f.ci, f.plan, f.deps);

  assert.equal(result.delivery.state, "succeeded");
  assert.deepEqual(f.transitions, ["succeeded"]);
});

test("deployment policy cannot finish on CI alone", async () => {
  const f = fixture();

  f.plan.deployment = {
    mode: "deploy",
    workflow: "deploy.yml",
    requiredJobs: ["api"],
    runtime: "orb-api",
  };

  const result = await advanceDeployment(null, f.journal, f.ci, f.plan, f.deps);

  assert.equal(result.delivery.state, "deploy_pending");
  assert.equal(result.verification.state, "unconfirmed");
  assert.deepEqual(f.transitions, ["deploy_pending"]);
});

test("terminal delivery is never reopened", async () => {
  const f = fixture("succeeded");
  const result = await advanceDeployment(null, f.journal, f.ci, f.plan, f.deps);

  assert.equal(result.delivery.state, "succeeded");
  assert.deepEqual(f.transitions, []);
});

test("foreign repository cannot use Orb runtime verification", async () => {
  const f = fixture();

  f.plan.repository = "example/foreign";
  f.plan.deployment = {
    mode: "deploy",
    workflow: "deploy.yml",
    requiredJobs: ["api"],
    runtime: "orb-api",
  };

  await assert.rejects(
    advanceDeployment(null, f.journal, f.ci, f.plan, f.deps),
    /DELIVERY_RUNTIME_UNSUPPORTED/,
  );

  assert.deepEqual(f.transitions, []);
});
