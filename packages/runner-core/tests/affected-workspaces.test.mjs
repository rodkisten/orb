import test from "node:test";
import assert from "node:assert/strict";
import { planAffectedWorkspaces } from "../src/affected-workspaces.mjs";

const inventory = [
  { name: "core", path: "packages/core", dependencies: [] },
  { name: "ui", path: "packages/ui", dependencies: ["core"] },
  { name: "web", path: "apps/web", dependencies: ["ui"] },
  { name: "other", path: "apps/other", dependencies: [] },
];
test("includes transitive dependents but excludes unrelated workspaces", () => {
  assert.deepEqual(
    planAffectedWorkspaces(inventory, ["packages/core/index.ts"]),
    {
      scope: "affected",
      names: ["core", "ui", "web"],
    },
  );
});
test("leaf changes only affect their owner", () => {
  assert.deepEqual(planAffectedWorkspaces(inventory, ["apps/web/index.ts"]), {
    scope: "affected",
    names: ["web"],
  });
});
test("shared or unmapped changes fall back to global checks", () => {
  for (const path of [
    "pnpm-lock.yaml",
    "tsconfig.json",
    "unknown/index.ts",
    "packages/core/tsconfig.json",
    "packages/core/package.json",
  ]) {
    assert.equal(planAffectedWorkspaces(inventory, [path]).scope, "global");
  }
});
test("cycles terminate and duplicate identities fall back safely", () => {
  const cycle = [
    { name: "a", path: "a", dependencies: ["b"] },
    { name: "b", path: "b", dependencies: ["a"] },
  ];
  assert.deepEqual(planAffectedWorkspaces(cycle, ["a/index.ts"]), {
    scope: "affected",
    names: ["a", "b"],
  });
  assert.equal(
    planAffectedWorkspaces([...inventory, inventory[0]], ["apps/web/index.ts"])
      .scope,
    "global",
  );
});
