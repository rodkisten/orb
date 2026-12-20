import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveWorkspaceTools } from "../src/workspace-tools.mjs";

test("nearest workspace config wins with hoisted executable", () => {
  const root = mkdtempSync(join(tmpdir(), "orb-tools-"));
  try {
    mkdirSync(join(root, "packages/app/src"), { recursive: true });
    mkdirSync(join(root, "node_modules/.bin"), { recursive: true });
    for (const name of ["eslint", "biome", "prettier"])
      writeFileSync(join(root, "node_modules/.bin", name), "");
    writeFileSync(join(root, "eslint.config.js"), "");
    writeFileSync(join(root, ".prettierrc"), "{}");
    writeFileSync(join(root, "packages/app/biome.json"), "{}");
    const result = resolveWorkspaceTools("packages/app/src/index.ts", root);
    assert.equal(result.lint.name, "biome");
    assert.equal(result.format.name, "biome");
    assert.equal(result.lint.cwd, join(root, "packages/app"));
    assert.equal(resolveWorkspaceTools("index.ts", root).lint.name, "eslint");
    assert.throws(
      () => resolveWorkspaceTools("../outside.ts", root),
      /outside workspace/,
    );
    writeFileSync(join(root, "packages/app/.oxlintrc.json"), "{}");
    assert.throws(
      () => resolveWorkspaceTools("packages/app/src/index.ts", root),
      /Configured tool unavailable: oxlint/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
