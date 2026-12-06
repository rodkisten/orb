import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyDeployJobs,
  deployTargetSchema,
  observeDeployJobs,
} from "../src/mcp/delivery-deploy.ts";

const target = {
  repository: "rodkisten/orb",
  sha: "a".repeat(40),
  workflow: "deploy.yml",
  runId: 100,
  attempt: 2,
  requiredJobs: ["api", "host"],
};

function job(name, overrides = {}) {
  return {
    id: name === "api" ? 1 : 2,
    run_id: 100,
    run_attempt: 2,
    name,
    status: "completed",
    conclusion: "success",
    ...overrides,
  };
}

function inventory(...jobs) {
  return { total_count: jobs.length, jobs };
}

function classify(...jobs) {
  return classifyDeployJobs(target, inventory(...jobs));
}

test("all required deployment jobs succeeded", () => {
  const result = classify(job("api"), job("host"));
  assert.equal(result.state, "succeeded");
  assert.equal(result.evidence.sha, target.sha);
  assert.equal(result.evidence.attempt, 2);
});

test("skipped deployment is never success", () => {
  const result = classify(job("api"), job("host", { conclusion: "skipped" }));
  assert.equal(result.state, "unconfirmed");
});

test("missing required job remains pending", () => {
  assert.equal(classify(job("api")).state, "pending");
});

test("failed deployment is reported", () => {
  assert.equal(
    classify(job("api"), job("host", { conclusion: "failure" })).state,
    "failed",
  );
});

test("running deployment is not completed", () => {
  assert.equal(
    classify(
      job("api"),
      job("host", {
        status: "in_progress",
        conclusion: null,
      }),
    ).state,
    "running",
  );
});

test("rejects jobs from another workflow run", () => {
  assert.equal(
    classify(job("api", { run_id: 101 }), job("host")).state,
    "unconfirmed",
  );
});

test("rejects jobs from another attempt", () => {
  assert.equal(
    classify(job("api", { run_attempt: 1 }), job("host")).state,
    "unconfirmed",
  );
});

test("rejects ambiguous job names", () => {
  assert.equal(
    classify(job("api"), job("api", { id: 3 }), job("host")).state,
    "unconfirmed",
  );
});

test("rejects duplicated job identity", () => {
  assert.equal(
    classify(job("api"), job("host", { id: 1 })).state,
    "unconfirmed",
  );
});

test("rejects incomplete paginated inventory", () => {
  assert.equal(
    classifyDeployJobs(target, {
      total_count: 3,
      jobs: [job("api"), job("host")],
    }).state,
    "unconfirmed",
  );
});

test("rejects contradictory active job conclusions", () => {
  assert.equal(
    classify(job("api"), job("host", { status: "in_progress" })).state,
    "unconfirmed",
  );
});

test("rejects unknown job states", () => {
  assert.equal(
    classify(
      job("api"),
      job("host", {
        status: "unknown",
        conclusion: null,
      }),
    ).state,
    "unconfirmed",
  );
});

test("rejects duplicate required job names", () => {
  assert.equal(
    deployTargetSchema.safeParse({
      ...target,
      requiredJobs: ["api", "api"],
    }).success,
    false,
  );
});

test("reads the exact immutable run attempt", async () => {
  const paths = [];

  const result = await observeDeployJobs(target, async (path) => {
    paths.push(path);
    return inventory(job("api"), job("host"));
  });

  assert.deepEqual(paths, ["/actions/runs/100/attempts/2/jobs?per_page=100"]);

  assert.equal(result.state, "succeeded");
});

test("transport failure never confirms deployment", async () => {
  const result = await observeDeployJobs(target, async () => {
    throw new Error("Network unavailable");
  });

  assert.equal(result.state, "unconfirmed");
});
