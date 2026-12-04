import test from "node:test";
import assert from "node:assert/strict";
import { affects, resolveScope } from "./deploy-scope.mjs";
test("API changes do not deploy web or host", () => {
  assert.deepEqual(
    resolveScope({
      message: "[deploy]",
      changed: (c) => affects(c, "apps/api/src/index.ts"),
    }),
    ["api"],
  );
});
test("shared workflow core affects both consumers", () => {
  assert.deepEqual(
    resolveScope({
      message: "[deploy]",
      changed: (c) => affects(c, "packages/workflow-core/src/index.ts"),
    }),
    ["api", "web"],
  );
});
test("host only and explicit targets", () => {
  assert.deepEqual(
    resolveScope({
      message: "[deploy]",
      changed: (c) => affects(c, "packages/host-agent/src/git-sync.mjs"),
    }),
    ["host"],
  );
  assert.deepEqual(
    resolveScope({ message: "[deploy:web]", changed: () => true }),
    ["web"],
  );
});
test("documentation does not trigger deployments", () => {
  assert.deepEqual(
    resolveScope({
      message: "[deploy]",
      changed: (c) => affects(c, "apps/api/README.md"),
    }),
    [],
  );
});
