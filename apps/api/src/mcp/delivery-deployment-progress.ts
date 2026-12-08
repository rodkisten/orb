import { DeliveryJournal } from "./delivery-journal";
import { DeliveryCiJournal } from "./delivery-ci-journal";
import type { DeliveryPlan } from "./delivery-plan";
import { discoverDeployment } from "./delivery-discovery";
import { verifyDeployment } from "./delivery-verification";
import { readDeploymentArtifact } from "./delivery-artifact";

type Dependencies = {
  github: (path: string) => Promise<unknown>;
  artifact: (
    target: Parameters<typeof readDeploymentArtifact>[0],
  ) => Promise<Awaited<ReturnType<typeof readDeploymentArtifact>>>;
  runtime: () => Promise<unknown>;
};

export async function advanceDeployment(
  db: D1Database,
  journal: DeliveryJournal,
  ci: DeliveryCiJournal,
  plan: DeliveryPlan,
  deps: Dependencies,
) {
  let delivery = await journal.get(plan.operationId, plan.repository);

  if (!delivery || !delivery.commit_sha) {
    return { delivery, verification: null };
  }

  if (
    !["ci_succeeded", "deploy_pending", "deploy_running", "verifying"].includes(
      delivery.state,
    )
  ) {
    return { delivery, verification: null };
  }

  if (plan.deployment.mode === "ci-only") {
    if (delivery.state === "ci_succeeded") {
      delivery = await journal.transition(delivery, "succeeded");
    }

    return { delivery, verification: null };
  }

  if (
    plan.repository.toLowerCase() !== "rodkisten/orb" ||
    plan.ci.branch !== "main" ||
    plan.deployment.workflow !== "deploy.yml"
  ) {
    throw new Error("DELIVERY_RUNTIME_UNSUPPORTED");
  }

  const source = await ci.get(plan.repository, plan.operationId);

  if (
    !source ||
    source.state !== "succeeded" ||
    source.commit_sha !== delivery.commit_sha ||
    !source.workflow_id ||
    !source.run_id ||
    !source.run_attempt
  ) {
    throw new Error("DELIVERY_CI_EVIDENCE_REQUIRED");
  }

  if (delivery.state === "ci_succeeded") {
    delivery = await journal.transition(delivery, "deploy_pending");
  }

  if (!delivery) {
    throw new Error("DELIVERY_JOURNAL_UNAVAILABLE");
  }

  const discovered = await discoverDeployment(
    {
      repository: plan.repository,
      sha: source.commit_sha,
      branch: plan.ci.branch,
      ci: {
        workflowId: source.workflow_id,
        runId: source.run_id,
        attempt: source.run_attempt,
      },
      workflow: plan.deployment.workflow,
    },
    deps,
  );

  if (discovered.state !== "discovered") {
    return { delivery, verification: discovered };
  }

  if (delivery.state === "deploy_pending") {
    delivery = await journal.transition(delivery, "deploy_running");
  }

  if (!delivery) {
    throw new Error("DELIVERY_JOURNAL_UNAVAILABLE");
  }

  const verification = await verifyDeployment(
    {
      ...discovered.target,
      requiredJobs: plan.deployment.requiredJobs,
    },
    deps,
  );

  if (verification.state === "failed") {
    delivery = await journal.transition(delivery, "failed");

    return { delivery, verification };
  }

  if (verification.state !== "succeeded") {
    return { delivery, verification };
  }

  if (delivery.state === "deploy_running") {
    delivery = await journal.transition(delivery, "verifying");
  }

  if (!delivery || delivery.state !== "verifying") {
    throw new Error("DELIVERY_CONCURRENT_UPDATE");
  }

  // Persist the proof and finish in one atomic SQL statement.
  // The CI revision must still match the observed source.
  const result = await db
    .prepare(
      `UPDATE delivery_operations
       SET state='succeeded',
           deployment_evidence_json=?,
           revision=revision+1,
           updated_at=?
       WHERE repository=? AND id=?
         AND state='verifying'
         AND revision=? AND commit_sha=?
         AND EXISTS (
           SELECT 1 FROM delivery_ci
           WHERE repository=? AND operation_id=?
             AND revision=? AND state='succeeded'
             AND commit_sha=?
         )`,
    )
    .bind(
      JSON.stringify({
        discovery: discovered,
        verification,
      }),
      Date.now(),
      delivery.repository,
      delivery.id,
      delivery.revision,
      delivery.commit_sha,
      source.repository,
      source.operation_id,
      source.revision,
      source.commit_sha,
    )
    .run();

  if (result.meta.changes !== 1) {
    throw new Error("DELIVERY_CONCURRENT_UPDATE");
  }

  delivery = await journal.get(plan.operationId, plan.repository);

  return { delivery, verification };
}
