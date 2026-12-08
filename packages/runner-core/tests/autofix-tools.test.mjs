import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveAutofixTools } from "../src/autofix-tools.mjs";

test("resolves nested workspace tools and hoisted binaries without downloads", () => {
  const root = mkdtempSync(join(tmpdir(), "orb-tools-"));
  try {
    mkdirSync(join(root, "apps/web/src"), { recursive: true });
    mkdirSync(join(root, "node_modules/.bin"), { recursive: true });
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ devDependencies: { prettier: "3", eslint: "9" } }),
    );
    writeFileSync(
      join(root, "apps/web/package.json"),
      JSON.stringify({ devDependencies: { oxlint: "1" } }),
    );
    for (const name of ["prettier", "eslint", "oxlint"])
      writeFileSync(join(root, "node_modules/.bin", name), "");
    const result = resolveAutofixTools(root, "apps/web/src/index.ts");
    assert.equal(result.lint.engine, "oxlint");
    assert.equal(result.lint.cwd, join(root, "apps/web"));
    assert.equal(result.format.engine, "prettier");
    assert.equal(resolveAutofixTools(root, "index.ts").lint.engine, "eslint");
    assert.throws(
      () => resolveAutofixTools(root, "../outside.ts"),
      /Invalid workspace/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("does not select missing or undeclared tools", () => {
  const root = mkdtempSync(join(tmpdir(), "orb-tools-"));
  try {
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ devDependencies: { oxlint: "1" } }),
    );
    assert.equal(resolveAutofixTools(root, "index.ts").lint, null);
    assert.equal(resolveAutofixTools(root, "index.ts").format, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
