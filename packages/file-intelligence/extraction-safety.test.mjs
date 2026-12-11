import test from "node:test";
import assert from "node:assert/strict";
import { assessExtraction } from "./extraction-safety.mjs";

const candidate = (hazards = [], dataFlow = { complete: false }) => ({
  source: "{}",
  hazards,
  dataFlow,
});

for (const hazard of [
  "ReturnStatement",
  "BreakStatement",
  "ContinueStatement",
  "YieldExpression",
  "ThisKeyword",
]) {
  test("blocks " + hazard, () => {
    const result = assessExtraction(candidate([hazard]));

    assert.equal(result.classification, "blocked");
    assert.ok(result.blockers.includes(hazard));
    assert.equal(result.autoApply, false);
  });
}

test("blocks external writes", () => {
  assert.ok(
    assessExtraction(
      candidate([], { externalWrites: ["total"] }),
    ).blockers.includes("external-writes"),
  );
});
test("reports escaping values and unknown effects", () => {
  const result = assessExtraction(
    candidate([], { outputs: ["value"], hazards: ["unknown-call-effects"] }),
  );

  assert.ok(result.review.includes("escaping-values"));
  assert.ok(result.review.includes("unknown-call-effects"));
});
test("never authorizes extraction even with complete flow", () => {
  assert.equal(
    assessExtraction(candidate([], { complete: true })).autoApply,
    false,
  );
});
test("reports missing source and incomplete flow", () => {
  const result = assessExtraction({});

  assert.ok(result.review.includes("truncated-context"));
  assert.ok(result.review.includes("incomplete-data-flow"));
});
