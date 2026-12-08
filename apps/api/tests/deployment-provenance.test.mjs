import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDeploymentProvenance } from "../../../scripts/deployment-provenance.mjs";

const sha = "a".repeat(40);

function fixture() {
  return {
    env: {
      GITHUB_REPOSITORY: "rodkisten/orb",
      GITHUB_EVENT_NAME: "workflow_run",
      GITHUB_RUN_ID: "200",
      GITHUB_RUN_ATTEMPT: "2",
      DEPLOY_SHA: sha,
    },
    event: {
      repository: {
        full_name: "rodkisten/orb",
      },
      workflow_run: {
        id: 100,
        workflow_id: 50,
        run_attempt: 3,
        event: "push",
        status: "completed",
        conclusion: "success",
        head_sha: sha,
        head_branch: "main",
        head_repository: {
          full_name: "rodkisten/orb",
        },
      },
    },
  };
}

function create(f, checkout = sha) {
  return createDeploymentProvenance(f.env, f.event, checkout);
}

test("binds source CI and deployment attempts", () => {
  const proof = create(fixture());

  assert.deepEqual(proof, {
    version: 1,
    repository: "rodkisten/orb",
    sha,
    branch: "main",
    ci: {
      workflowId: 50,
      runId: 100,
      attempt: 3,
    },
    deploy: {
      workflow: "deploy.yml",
      runId: 200,
      attempt: 2,
    },
  });
});

test("rejects checkout SHA mismatch", () => {
  assert.throws(() => create(fixture(), "b".repeat(40)), /DEPLOY_SHA_MISMATCH/);
});

test("rejects another source commit", () => {
  const f = fixture();
  f.event.workflow_run.head_sha = "b".repeat(40);
  assert.throws(() => create(f), /INVALID_SOURCE_CI/);
});

test("rejects unsuccessful source CI", () => {
  const f = fixture();
  f.event.workflow_run.conclusion = "failure";
  assert.throws(() => create(f), /INVALID_SOURCE_CI/);
});

test("rejects incomplete source CI", () => {
  const f = fixture();
  f.event.workflow_run.status = "in_progress";
  assert.throws(() => create(f), /INVALID_SOURCE_CI/);
});

test("rejects fork source", () => {
  const f = fixture();
  f.event.workflow_run.head_repository.full_name = "someone/orb";
  assert.throws(() => create(f), /INVALID_SOURCE_CI/);
});

test("rejects another event repository", () => {
  const f = fixture();
  f.event.repository.full_name = "someone/orb";
  assert.throws(() => create(f), /INVALID_SOURCE_CI/);
});

test("rejects another source branch", () => {
  const f = fixture();
  f.event.workflow_run.head_branch = "feature";
  assert.throws(() => create(f), /INVALID_SOURCE_CI/);
});

test("rejects unrelated source events", () => {
  const f = fixture();
  f.event.workflow_run.event = "pull_request";
  assert.throws(() => create(f), /INVALID_SOURCE_CI/);
});

test("manual deploy cannot impersonate automatic CI", () => {
  const f = fixture();
  f.env.GITHUB_EVENT_NAME = "workflow_dispatch";
  assert.throws(() => create(f), /UNSUPPORTED_DEPLOY_EVENT/);
});

test("rejects malformed attempt identities", () => {
  for (const value of ["0", "-1", "1.5", "1e3", "9007199254740992", "", true]) {
    const f = fixture();
    f.env.GITHUB_RUN_ATTEMPT = value;
    assert.throws(() => create(f), /INVALID_RUN_ID/);
  }
});

test("artifact name is scoped to run and attempt", () => {
  const workflow = readFileSync(
    new URL("../../../.github/workflows/deploy.yml", import.meta.url),
    "utf8",
  );

  assert.ok(
    workflow.includes(
      "orb-deploy-provenance-${{ github.run_id }}-${{ github.run_attempt }}",
    ),
  );

  assert.ok(
    workflow.includes(
      'node scripts/deployment-provenance.mjs "$(git rev-parse HEAD)"',
    ),
  );
});
