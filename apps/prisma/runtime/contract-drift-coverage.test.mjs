import test from "node:test";
import assert from "node:assert/strict";
import { compareContracts } from "./contract-drift.mjs";

const contract = (schema) => ({
  operation: "HomeTimeline",
  queryId: "knownId123",
  endpoint: "https://api.x.com/graphql/knownId123/HomeTimeline",
  method: "GET",
  variables: [],
  features: [],
  responseSchema: schema,
});
const schema = (fields, truncated = false) => ({
  type: "object",
  fields: {
    data: { type: "object", fields, truncated },
  },
});

test("partial capture does not assert removed fields", () => {
  const earlier = contract(schema({ result: { type: "string" } }));
  const later = contract(schema({}, true));
  const drift = compareContracts(earlier, later);

  assert.equal(drift.response.uncertain, true);
  assert.equal(drift.response.breaking, false);
  assert.ok(
    drift.response.changes.some(
      (change) => change.kind === "not-observed" && change.uncertain,
    ),
  );
});

test("complete capture detects missing fields", () => {
  const earlier = contract(schema({ result: { type: "string" } }));
  const later = contract(schema({}));
  const drift = compareContracts(earlier, later);

  assert.equal(drift.response.uncertain, false);
  assert.equal(drift.response.breaking, true);
});

test("detects nested array item types", () => {
  const earlier = contract(
    schema({
      entries: { type: "array", items: [{ type: "string" }], truncated: false },
    }),
  );
  const later = contract(
    schema({
      entries: { type: "array", items: [{ type: "number" }], truncated: false },
    }),
  );
  const drift = compareContracts(earlier, later);

  assert.ok(
    drift.response.changes.some(
      (change) =>
        change.kind === "type" &&
        change.path.join(".") === "data.entries.items",
    ),
  );
  assert.equal(drift.response.breaking, true);
});

test("multiple sampled array variants require confirmation", () => {
  const earlier = contract(
    schema({
      entries: { type: "array", items: [{ type: "string" }], truncated: false },
    }),
  );
  const later = contract(
    schema({
      entries: {
        type: "array",
        items: [{ type: "string" }, { type: "number" }],
        truncated: false,
      },
    }),
  );

  assert.equal(compareContracts(earlier, later).response.uncertain, true);
});

test("reports query ID changes without forcing response drift", () => {
  const earlier = contract(schema({ result: { type: "string" } }));
  const later = {
    ...earlier,
    queryId: "updatedId123",
    endpoint: "https://api.x.com/graphql/updatedId123/HomeTimeline",
  };
  const drift = compareContracts(earlier, later);

  assert.deepEqual(drift.queryId, {
    before: "knownId123",
    after: "updatedId123",
  });
  assert.equal(drift.response.state, "same");
});
