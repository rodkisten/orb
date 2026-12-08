import test from "node:test";
import assert from "node:assert/strict";
import { classifyCiRuns, observeCi } from "../src/mcp/delivery-ci.ts";

const target = {
  repository: "rodkisten/orb",
  sha: "a".repeat(40),
  workflow: "ci.yml",
  branch: "main",
};

const run = {
  id: 100,
  workflow_id: 20,
  run_attempt: 1,
  head_sha: target.sha,
  head_branch: "main",
  event: "push",
  status: "completed",
  conclusion: "success",
  created_at: "2026-12-06T09:00:00Z",
  head_repository: {
    full_name: target.repository,
  },
};

const response = (...runs) => ({
  total_count: runs.length,
  workflow_runs: runs,
});

const classify = (...runs) => classifyCiRuns(target, response(...runs), 20);

test("accepts successful CI for exact immutable SHA", () => {
  const result = classify(run);
  assert.equal(result.state, "succeeded");
  assert.equal(result.evidence.sha, target.sha);
  assert.equal(result.evidence.runId, 100);
});

test("rejects success for another commit", () => {
  assert.equal(
    classify({
      ...run,
      head_sha: "b".repeat(40),
    }).state,
    "pending",
  );
});

test("rejects another workflow", () => {
  assert.equal(
    classify({
      ...run,
      workflow_id: 21,
    }).state,
    "pending",
  );
});

test("rejects another branch", () => {
  assert.equal(
    classify({
      ...run,
      head_branch: "develop",
    }).state,
    "pending",
  );
});

test("rejects fork evidence", () => {
  assert.equal(
    classify({
      ...run,
      head_repository: {
        full_name: "other/orb",
      },
    }).state,
    "pending",
  );
});

test("rejects unrelated workflow events", () => {
  assert.equal(
    classify({
      ...run,
      event: "pull_request",
    }).state,
    "pending",
  );
});

test("missing run remains pending", () => {
  assert.equal(classify().state, "pending");
});

test("queued run is not success", () => {
  assert.equal(
    classify({
      ...run,
      status: "queued",
      conclusion: null,
    }).state,
    "pending",
  );
});

test("running CI remains active", () => {
  assert.equal(
    classify({
      ...run,
      status: "in_progress",
      conclusion: null,
    }).state,
    "running",
  );
});

test("failed CI is terminal evidence", () => {
  assert.equal(
    classify({
      ...run,
      conclusion: "failure",
    }).state,
    "failed",
  );
});

test("skipped CI never confirms success", () => {
  assert.equal(
    classify({
      ...run,
      conclusion: "skipped",
    }).state,
    "unconfirmed",
  );
});

test("latest run supersedes an older successful run", () => {
  assert.equal(
    classify(run, {
      ...run,
      id: 101,
      status: "in_progress",
      conclusion: null,
      created_at: "2026-12-06T09:01:00Z",
    }).state,
    "running",
  );
});

test("latest attempt supersedes an older attempt", () => {
  assert.equal(
    classify(run, {
      ...run,
      run_attempt: 2,
      conclusion: "failure",
    }).state,
    "failed",
  );
});

test("incomplete inventory never confirms success", () => {
  assert.equal(
    classifyCiRuns(
      target,
      {
        total_count: 101,
        workflow_runs: [run],
      },
      20,
    ).state,
    "unconfirmed",
  );
});

test("unknown and contradictory states fail closed", () => {
  assert.equal(
    classify({
      ...run,
      status: "unknown",
    }).state,
    "unconfirmed",
  );

  assert.equal(
    classify({
      ...run,
      status: "in_progress",
    }).state,
    "unconfirmed",
  );
});

test("observer resolves workflow identity before listing runs", async () => {
  const paths = [];

  const result = await observeCi(target, async (path) => {
    paths.push(path);

    if (paths.length === 1) {
      return {
        id: 20,
        path: ".github/workflows/ci.yml",
      };
    }

    return response(run);
  });

  assert.equal(result.state, "succeeded");
  assert.equal(paths[0], "/actions/workflows/ci.yml");
  assert.match(paths[1], /head_sha=a{40}/);
  assert.match(paths[1], /branch=main/);
  assert.match(paths[1], /event=push/);
});

test("observer rejects incorrect workflow identity", async () => {
  const result = await observeCi(target, async () => ({
    id: 20,
    path: ".github/workflows/other.yml",
  }));

  assert.equal(result.state, "unconfirmed");
});

test("transport failure never confirms CI", async () => {
  const result = await observeCi(target, async () => {
    throw new Error("network failure");
  });

  assert.equal(result.state, "unconfirmed");
});
