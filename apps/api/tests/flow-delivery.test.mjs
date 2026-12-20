import test from "node:test";
import assert from "node:assert/strict";
import {
  flowDeliveryPolicy,
  observeFlowDelivery,
} from "../src/flow-delivery.ts";

const sha = "a".repeat(40);
const policy = {
  repository: "rodkisten/orb",
  branch: "feat/orb-flow",
  ciWorkflow: "ci.yml",
  deployWorkflow: "deploy.yml",
  requiredJobs: ["api"],
};
const identity = {
  repository: policy.repository,
  branch: policy.branch,
  sha,
  ci: { workflowId: 50, runId: 100, attempt: 1 },
  deploy: { workflow: "deploy.yml", runId: 200, attempt: 2 },
};

function fixture(runtimeSha = sha) {
  return {
    github: async (path) => {
      if (path === "/actions/workflows/ci.yml")
        return { id: 50, path: ".github/workflows/ci.yml" };

      if (path.startsWith("/actions/workflows/50/runs?"))
        return {
          total_count: 1,
          workflow_runs: [
            {
              id: 100,
              workflow_id: 50,
              run_attempt: 1,
              head_sha: sha,
              head_branch: policy.branch,
              event: "push",
              status: "completed",
              conclusion: "success",
              created_at: "2026-12-19T00:00:00Z",
              head_repository: { full_name: policy.repository },
            },
          ],
        };

      if (path === "/actions/workflows/deploy.yml")
        return { id: 60, path: ".github/workflows/deploy.yml" };

      if (path.startsWith("/actions/workflows/60/runs?"))
        return {
          total_count: 1,
          workflow_runs: [
            {
              id: 200,
              workflow_id: 60,
              run_attempt: 2,
              event: "workflow_run",
              repository: { full_name: policy.repository },
            },
          ],
        };

      if (path === "/actions/runs/200/attempts/2/jobs?per_page=100")
        return {
          total_count: 1,
          jobs: [
            {
              id: 300,
              run_id: 200,
              run_attempt: 2,
              name: "api",
              status: "completed",
              conclusion: "success",
            },
          ],
        };

      throw new Error("unexpected " + path);
    },
    artifact: async () => ({
      confirmed: true,
      evidence: { ...identity, version: 1 },
    }),
    runtime: async () => ({
      service: "orb-api",
      status: "ok",
      releaseConfirmed: true,
      releaseSha: runtimeSha,
    }),
  };
}

test("delivery configuration is explicit, branch scoped, and versioned by digest", async () => {
  assert.equal(
    await flowDeliveryPolicy(undefined, policy.repository, policy.branch),
    null,
  );
  assert.equal(
    await flowDeliveryPolicy(JSON.stringify(policy), policy.repository, "main"),
    null,
  );
  assert.equal(
    await flowDeliveryPolicy(
      JSON.stringify({ ...policy, branch: "main" }),
      policy.repository,
      "main",
    ),
    null,
  );

  const a = await flowDeliveryPolicy(
    JSON.stringify(policy),
    policy.repository,
    policy.branch,
  );
  const b = await flowDeliveryPolicy(
    JSON.stringify({ ...policy, requiredJobs: ["api", "smoke"] }),
    policy.repository,
    policy.branch,
  );

  assert.notEqual(a.digest, b.digest);
});

test("confirmation requires CI, artifact, jobs, and exact runtime SHA", async () => {
  assert.deepEqual(await observeFlowDelivery(policy, sha, fixture()), {
    state: "confirmed",
    sha,
  });
  assert.deepEqual(
    await observeFlowDelivery(policy, sha, fixture("b".repeat(40))),
    {
      state: "pending",
    },
  );

  const noArtifact = {
    ...fixture(),
    artifact: async () => ({ confirmed: false, reason: "missing" }),
  };

  assert.deepEqual(await observeFlowDelivery(policy, sha, noArtifact), {
    state: "pending",
  });
});
