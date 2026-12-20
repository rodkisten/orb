import test from "node:test";
import assert from "node:assert/strict";
import { inferSchema } from "./schema-inference.mjs";
import { diffSchemas } from "./schema-diff.mjs";

test("infers structure without retaining scalar values", () => {
  const schema = inferSchema({
    id: "private-value",
    enabled: true,
    items: [1, "private-value", null],
  });

  assert.equal(schema.fields.id.type, "string");
  assert.equal(schema.fields.enabled.type, "boolean");
  assert.equal(schema.fields.items.items.length, 3);
  assert.doesNotMatch(JSON.stringify(schema), /private-value/);
});

test("inference is deterministic across field ordering", () => {
  assert.deepEqual(
    inferSchema({ a: 1, b: true }),
    inferSchema({ b: false, a: 2 }),
  );
});

test("bounds cycles and deep structures", () => {
  const cyclic = {};
  cyclic.self = cyclic;
  assert.equal(inferSchema(cyclic).fields.self.truncated, true);

  const schema = inferSchema(
    {
      a: { b: { c: 1 } },
    },
    { maxDepth: 1 },
  );

  assert.equal(schema.fields.a.fields.b.truncated, true);
});

test("classifies added fields as additive", () => {
  const diff = diffSchemas(
    inferSchema({ id: "a" }),
    inferSchema({ id: "b", enabled: true }),
  );
  assert.equal(diff.status, "additive");
});

test("classifies changed types as potentially breaking", () => {
  const diff = diffSchemas(inferSchema({ id: "a" }), inferSchema({ id: 1 }));
  assert.equal(diff.status, "potentially-breaking");
});

test("missing fields are not claimed to be removed", () => {
  const diff = diffSchemas(
    inferSchema({ id: 1, enabled: true }),
    inferSchema({ id: 2 }),
  );
  assert.equal(diff.changes[0].kind, "field-not-observed");
});
