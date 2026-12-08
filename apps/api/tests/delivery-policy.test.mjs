import assert from "node:assert/strict";
import test from "node:test";
import {
  deliveryPlanSchema,
  deploymentPolicySchema,
  publicationInput,
} from "../src/mcp/delivery-plan.ts";

const base = {
  repository: "rodkisten/orb",
  operationId: "delivery-policy-001",
  id: "00000000-0000-4000-8000-000000000001",
  fingerprint: "a".repeat(64),
  message: "feat: delivery policy",
  ci: { branch: "main", workflow: "ci.yml" },
};

const deploy = {
  mode: "deploy",
  workflow: "deploy.yml",
  requiredJobs: ["api"],
  runtime: "orb-api",
};

test("legacy plans retain CI-only semantics", () => {
  const plan = deliveryPlanSchema.parse(base);
  assert.deepEqual(plan.deployment, { mode: "ci-only" });
});

test("accepts explicit CI-only policy", () => {
  assert.equal(
    deploymentPolicySchema.parse({ mode: "ci-only" }).mode,
    "ci-only",
  );
});

test("accepts deployment policy with required runtime", () => {
  const plan = deliveryPlanSchema.parse({
    ...base,
    deployment: deploy,
  });
  assert.deepEqual(plan.deployment, deploy);
});

test("rejects duplicate deployment jobs", () => {
  assert.equal(
    deploymentPolicySchema.safeParse({
      ...deploy,
      requiredJobs: ["api", "api"],
    }).success,
    false,
  );
});

test("rejects empty deployment jobs", () => {
  assert.equal(
    deploymentPolicySchema.safeParse({
      ...deploy,
      requiredJobs: [],
    }).success,
    false,
  );
});

test("rejects arbitrary runtime URLs", () => {
  assert.equal(
    deploymentPolicySchema.safeParse({
      ...deploy,
      runtime: "https://example.com",
    }).success,
    false,
  );
});

test("rejects workflow traversal", () => {
  assert.equal(
    deploymentPolicySchema.safeParse({
      ...deploy,
      workflow: "../deploy.yml",
    }).success,
    false,
  );
});

test("rejects deployment overrides on CI-only plans", () => {
  assert.equal(
    deploymentPolicySchema.safeParse({
      mode: "ci-only",
      workflow: "deploy.yml",
    }).success,
    false,
  );
});

test("publication receives no deployment policy", () => {
  const plan = deliveryPlanSchema.parse({
    ...base,
    deployment: deploy,
  });

  const publication = publicationInput(plan);
  assert.equal("deployment" in publication, false);
  assert.equal("ci" in publication, false);
});
