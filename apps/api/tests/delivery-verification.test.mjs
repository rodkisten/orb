import test from "node:test";
import assert from "node:assert/strict";

import {
  verifyDeployment,
  verifyRuntime,
} from "../src/mcp/delivery-verification.ts";

const sha = "a".repeat(40);

const identity = {
  repository: "rodkisten/orb",
  sha,
  branch: "main",
  ci: {
    workflowId: 50,
    runId: 100,
    attempt: 1,
  },
  deploy: {
    workflow: "deploy.yml",
    runId: 200,
    attempt: 2,
  },
};

const target = {
  ...identity,
  requiredJobs: ["api"],
};

function fixture(overrides = {}) {
  return {
    artifact: async () => ({
      confirmed: true,
      evidence: {
        ...identity,
        version: 1,
      },
    }),
    github: async () => ({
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
    }),
    runtime: async () => ({
      status: "ok",
      service: "orb-api",
      releaseSha: sha,
      releaseConfirmed: true,
    }),
    ...overrides,
  };
}

test("confirms provenance, jobs and runtime together", async () => {
  const result = await verifyDeployment(target, fixture());
  assert.equal(result.state, "succeeded");
  assert.equal(result.stage, "verified");
  assert.equal(result.runtime.releaseSha, sha);
});

test("missing artifact prevents job and runtime verification", async () => {
  let calls = 0;
  const result = await verifyDeployment(
    target,
    fixture({
      artifact: async () => ({
        confirmed: false,
        reason: "missing",
      }),
      github: async () => {
        calls++;
      },
      runtime: async () => {
        calls++;
      },
    }),
  );
  assert.equal(result.state, "unconfirmed");
  assert.equal(result.stage, "provenance");
  assert.equal(calls, 0);
});

test("revalidates provenance returned by the artifact reader", async () => {
  const result = await verifyDeployment(
    target,
    fixture({
      artifact: async () => ({
        confirmed: true,
        evidence: {
          ...identity,
          version: 1,
          sha: "b".repeat(40),
        },
      }),
    }),
  );
  assert.equal(result.state, "unconfirmed");
  assert.equal(result.stage, "provenance");
});

test("failed jobs never reach runtime verification", async () => {
  let calls = 0;
  const result = await verifyDeployment(
    target,
    fixture({
      github: async () => ({
        total_count: 1,
        jobs: [
          {
            id: 300,
            run_id: 200,
            run_attempt: 2,
            name: "api",
            status: "completed",
            conclusion: "failure",
          },
        ],
      }),
      runtime: async () => {
        calls++;
      },
    }),
  );
  assert.equal(result.state, "failed");
  assert.equal(result.stage, "jobs");
  assert.equal(calls, 0);
});

test("missing required jobs remain pending", async () => {
  const result = await verifyDeployment(
    target,
    fixture({
      github: async () => ({
        total_count: 0,
        jobs: [],
      }),
    }),
  );
  assert.equal(result.state, "pending");
});

test("successful workflow with stale runtime is unconfirmed", async () => {
  const result = await verifyDeployment(
    target,
    fixture({
      runtime: async () => ({
        status: "ok",
        service: "orb-api",
        releaseConfirmed: true,
        releaseSha: "b".repeat(40),
      }),
    }),
  );
  assert.equal(result.state, "unconfirmed");
  assert.equal(result.stage, "runtime");
});

test("unavailable runtime is never successful", async () => {
  const result = await verifyDeployment(
    target,
    fixture({
      runtime: async () => {
        throw new Error("private transport error");
      },
    }),
  );
  assert.equal(result.state, "unconfirmed");
  assert.equal(result.reason, "DEPLOY_RUNTIME_UNAVAILABLE");
});

test("runtime must identify the expected service", () => {
  assert.equal(
    verifyRuntime(sha, {
      status: "ok",
      service: "another-service",
      releaseConfirmed: true,
      releaseSha: sha,
    }),
    false,
  );
});

test("runtime must explicitly confirm its release", () => {
  assert.equal(
    verifyRuntime(sha, {
      status: "ok",
      service: "orb-api",
      releaseSha: sha,
    }),
    false,
  );
});

test("duplicate required jobs are rejected", async () => {
  await assert.rejects(() =>
    verifyDeployment(
      {
        ...target,
        requiredJobs: ["api", "api"],
      },
      fixture(),
    ),
  );
});
