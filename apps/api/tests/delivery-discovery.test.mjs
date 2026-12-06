import test from "node:test";
import assert from "node:assert/strict";
import { discoverDeployment } from "../src/mcp/delivery-discovery.ts";

const input = {
  repository: "rodkisten/orb",
  sha: "a".repeat(40),
  branch: "main",
  workflow: "deploy.yml",
  ci: { workflowId: 50, runId: 100, attempt: 1 },
};

const run = (id, extra = {}) => ({
  id,
  workflow_id: 80,
  run_attempt: 1,
  event: "workflow_run",
  repository: { full_name: input.repository },
  ...extra,
});

function fixture(runs, matching = [], options = {}) {
  const calls = [];

  return {
    calls,
    github: async (path) => {
      if (path.includes("deploy.yml")) {
        return {
          id: 80,
          path: options.path ?? ".github/workflows/deploy.yml",
        };
      }

      return {
        total_count: options.total ?? runs.length,
        workflow_runs: runs,
      };
    },
    artifact: async (target) => {
      calls.push(target.deploy.runId);

      if (!matching.includes(target.deploy.runId))
        return { confirmed: false, reason: "NOT_FOUND" };

      return {
        confirmed: true,
        evidence: {
          version: 1,
          ...target,
          ...(options.override ?? {}),
        },
      };
    },
  };
}

test("discovers exact provenance, not merely the newest run", async () => {
  const result = await discoverDeployment(
    input,
    fixture([run(201), run(202)], [201]),
  );
  assert.equal(result.state, "discovered");
  assert.equal(result.target.deploy.runId, 201);
});

test("rejects mismatched source CI", async () => {
  const result = await discoverDeployment(
    input,
    fixture([run(201)], [201], {
      override: { ci: { ...input.ci, attempt: 2 } },
    }),
  );
  assert.equal(result.state, "unconfirmed");
});

test("rejects mismatched commit", async () => {
  const result = await discoverDeployment(
    input,
    fixture([run(201)], [201], {
      override: { sha: "b".repeat(40) },
    }),
  );
  assert.equal(result.state, "unconfirmed");
});

test("rejects ambiguous matching deployments", async () => {
  const result = await discoverDeployment(
    input,
    fixture([run(201), run(202)], [201, 202]),
  );
  assert.equal(result.reason, "DEPLOY_AMBIGUOUS_PROVENANCE");
});

test("ignores manual runs and foreign repositories", async () => {
  const deps = fixture(
    [
      run(201, { event: "workflow_dispatch" }),
      run(202, { repository: { full_name: "other/orb" } }),
      run(203, { workflow_id: 99 }),
    ],
    [201, 202, 203],
  );

  const result = await discoverDeployment(input, deps);
  assert.equal(result.state, "unconfirmed");
  assert.equal(deps.calls.length, 0);
});

test("rejects an unexpected workflow path", async () => {
  const result = await discoverDeployment(
    input,
    fixture([], [], { path: ".github/workflows/other.yml" }),
  );
  assert.equal(result.reason, "DEPLOY_WORKFLOW_MISMATCH");
});

test("bounds artifact discovery to ten candidates", async () => {
  const deps = fixture(Array.from({ length: 20 }, (_, i) => run(200 + i)));

  const result = await discoverDeployment(input, deps);
  assert.equal(deps.calls.length, 10);
  assert.equal(result.reason, "DEPLOY_SEARCH_INCOMPLETE");
});

test("incomplete inventory cannot prove absence", async () => {
  const result = await discoverDeployment(
    input,
    fixture([], [], { total: 200 }),
  );
  assert.equal(result.reason, "DEPLOY_SEARCH_INCOMPLETE");
});

test("rejects duplicate run identities", async () => {
  const result = await discoverDeployment(input, fixture([run(201), run(201)]));
  assert.equal(result.reason, "DEPLOY_DUPLICATE_RUN");
});

test("transport failures remain unconfirmed", async () => {
  const result = await discoverDeployment(input, {
    github: async () => {
      throw new Error("private token");
    },
    artifact: async () => {
      throw new Error("unexpected");
    },
  });

  assert.equal(result.reason, "DEPLOY_DISCOVERY_UNAVAILABLE");
  assert.ok(!JSON.stringify(result).includes("private token"));
});
