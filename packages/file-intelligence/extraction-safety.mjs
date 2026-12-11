/** A risk assessment, never a proof of semantic equivalence. */
export function assessExtraction(candidate) {
  const flow = candidate.dataFlow;
  const blockers = new Set();
  const review = new Set();

  for (const hazard of candidate.hazards ?? []) {
    if (
      [
        "ReturnStatement",
        "BreakStatement",
        "ContinueStatement",
        "YieldExpression",
        "ThisKeyword",
      ].includes(hazard)
    )
      blockers.add(hazard);
    else review.add(hazard);
  }

  for (const hazard of flow?.hazards ?? []) review.add(hazard);

  if (flow?.externalWrites?.length) blockers.add("external-writes");

  if (flow?.outputs?.length) review.add("escaping-values");

  if (!flow || !flow.complete) review.add("incomplete-data-flow");

  if (flow?.truncated || !candidate.source) review.add("truncated-context");

  return {
    classification: blockers.size ? "blocked" : "requires-review",
    blockers: [...blockers],
    review: [...review],
    autoApply: false,
  };
}
