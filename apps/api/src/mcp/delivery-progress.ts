import { DeliveryJournal } from "./delivery-journal";
import { DeliveryCiJournal } from "./delivery-ci-journal";
import { observeCi } from "./delivery-ci";
import { type DeliveryPlan } from "./delivery-plan";

export async function advanceDeliveryCi(
  journal: DeliveryJournal,
  ci: DeliveryCiJournal,
  plan: DeliveryPlan,
  read: Parameters<typeof observeCi>[1],
) {
  let row = await journal.get(plan.operationId, plan.repository);

  if (!row) throw new Error("DELIVERY_NOT_FOUND");

  if (!["published", "ci_pending", "ci_running"].includes(row.state)) {
    return { delivery: row, observation: null };
  }

  if (!row.commit_sha) {
    throw new Error("DELIVERY_SHA_REQUIRED");
  }

  const target = {
    repository: plan.repository,
    sha: row.commit_sha,
    ...plan.ci,
  };

  let evidence = await ci.bind(plan.operationId, target);

  if (row.state === "published") {
    row = await journal.transition(row, "ci_pending");

    if (!row) {
      throw new Error("DELIVERY_JOURNAL_UNAVAILABLE");
    }
  }

  const observation = await observeCi(target, read);

  evidence = await ci.record(evidence, observation);

  // Never advance from cached success when the current
  // observation is unavailable or contradictory.
  if (
    observation.state === "succeeded" &&
    evidence.state === "succeeded" &&
    evidence.run_id === observation.evidence.runId &&
    evidence.run_attempt === observation.evidence.attempt
  ) {
    row = await journal.transition(row, "ci_succeeded");
  } else if (
    observation.state === "failed" &&
    evidence.state === "failed" &&
    evidence.run_id === observation.evidence.runId &&
    evidence.run_attempt === observation.evidence.attempt
  ) {
    row = await journal.transition(row, "failed");
  } else if (observation.state === "running" && row.state === "ci_pending") {
    row = await journal.transition(row, "ci_running");
  }

  if (!row) {
    throw new Error("DELIVERY_JOURNAL_UNAVAILABLE");
  }

  return {
    delivery: row,
    observation,
    evidence,
  };
}
