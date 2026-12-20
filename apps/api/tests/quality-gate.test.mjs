import assert from "node:assert/strict";
import { test } from "node:test";
import { planQualityGate } from "../src/mcp/quality-gate.ts";

test("missing config does not enable a speculative gate", () => {
  assert.deepEqual(planQualityGate(null, ["src/main.ts"]), {
    configured: false,
    checks: [],
    skipped: [],
  });
});

test("pnpm preset picks TypeScript checks from root and nested paths", () => {
  const source = "version: 1\\nextends: orb:typescript/pnpm\\n".replaceAll(
    "\\n",
    "\n",
  );
  for (const path of ["index.ts", "src/components/Button.tsx"]) {
    const plan = planQualityGate(source, [path]);
    assert.deepEqual(
      plan.checks.map((entry) => entry.name),
      ["typecheck", "test"],
    );
  }
});

test("module variants and workspace manifests trigger typecheck", () => {
  for (const path of [
    "packages/core/src/index.mts",
    "apps/web/index.cts",
    "packages/core/index.mjs",
    "pnpm-workspace.yaml",
  ]) {
    assert.ok(
      planQualityGate("version: 1\nextends: orb:typescript/pnpm\n", [
        path,
      ]).checks.some((check) => check.task === "typecheck"),
      path,
    );
  }
});
test("dependency lockfiles trigger tests in both TypeScript presets", () => {
  for (const [preset, lock] of [
    ["pnpm", "pnpm-lock.yaml"],
    ["npm", "package-lock.json"],
  ]) {
    const plan = planQualityGate(
      "version: 1\nextends: orb:typescript/" + preset,
      [lock],
    );
    assert.deepEqual(
      plan.checks.map((entry) => entry.name),
      ["typecheck", "test"],
    );
  }
});

test("whole-tree Prettier cannot be selected by precommit policy", () => {
  for (const task of ["format", "npm-format"])
    assert.throws(
      () =>
        planQualityGate(
          "version: 1\nhooks:\n  pre-commit:\n    checks:\n      prettier:\n        task: " +
            task,
          ["index.ts"],
        ),
      /INVALID_CONFIG/,
    );
});

test("formatter defaults to TypeScript profiles and supports explicit opt-out", () => {
  for (const preset of ["pnpm", "npm"]) {
    const config = "version: 1\nextends: orb:typescript/" + preset;
    assert.equal(planQualityGate(config, ["index.ts"]).formatter, "auto");
    assert.equal(
      planQualityGate(config + "\nhooks:\n  pre-commit:\n    formatter: off", [
        "index.ts",
      ]).formatter,
      undefined,
    );
  }
  const rust = "version: 1\nextends: orb:rust/cargo";
  assert.equal(planQualityGate(rust, ["README.md"]).formatter, undefined);
  assert.throws(
    () =>
      planQualityGate(
        rust + "\nhooks:\n  pre-commit:\n    formatter: prettier-diff",
        ["README.md"],
      ),
    /INCOMPATIBLE_FORMATTER/,
  );
});

test("custom checks require explicit formatter opt-in", () => {
  const config =
    "version: 1\nhooks:\n  pre-commit:\n    checks:\n      test:\n        task: test";
  assert.equal(planQualityGate(config, ["index.ts"]).formatter, undefined);
  assert.equal(
    planQualityGate(config + "\n    formatter: prettier-diff", ["index.ts"])
      .formatter,
    "prettier-diff",
  );
});

test("unrelated files are explicitly skipped", () => {
  const plan = planQualityGate("version: 1\nextends: orb:typescript/pnpm\n", [
    "README.md",
  ]);
  assert.deepEqual(plan.checks, []);
  assert.deepEqual(plan.skipped, ["typecheck", "test"]);
});

test("changing .orb.yml schedules every check", () => {
  const plan = planQualityGate("version: 1\nextends: orb:rust/cargo\n", [
    ".orb.yml",
  ]);
  assert.deepEqual(
    plan.checks.map((entry) => entry.task),
    ["rust-format", "rust-check", "rust-test"],
  );
});

test("custom checks override presets and remain constrained to runner tasks", () => {
  const source = [
    "version: 1",
    "extends: orb:typescript/pnpm",
    "hooks:",
    "  pre-commit:",
    "    checks:",
    "      test:",
    "        task: npm-test",
    "        when:",
    '          files: ["**/*.spec.ts"]',
  ].join("\n");
  const plan = planQualityGate(source, ["src/component.spec.ts"]);
  assert.equal(
    plan.checks.find((entry) => entry.name === "test")?.task,
    "npm-test",
  );
  assert.equal(plan.checks.length, 2);
});

test("invalid YAML, duplicate keys, unknown tasks and shell injection fail closed", () => {
  const invalid = [
    "version: [",
    "version: 1\nversion: 1",
    "version: 2\nextends: orb:typescript/pnpm",
    "version: 1\nhooks:\n  pre-commit:\n    checks:\n      x:\n        task: 'test; curl example.com'",
    "version: 1\nhooks:\n  pre-commit:\n    checks:\n      x:\n        task: test\n        run: 'curl example.com'",
    "version: 1\nhooks:\n  pre-commit:\n    checks:\n      x:\n        task: test\n        when:\n          files: ['../secret']",
  ];
  for (const value of invalid)
    assert.throws(
      () => planQualityGate(value, ["src/x.ts"]),
      /ORB_QUALITY_GATE/,
    );
});

test("empty config, oversized files and invalid paths fail closed", () => {
  assert.throws(() => planQualityGate("version: 1", []), /CHECK_COUNT/);
  assert.throws(
    () => planQualityGate("x".repeat(65537), []),
    /CONFIG_TOO_LARGE/,
  );
  assert.throws(
    () => planQualityGate("version: 1\nextends: orb:rust/cargo", ["../escape"]),
    /INVALID_CHANGED_PATH/,
  );
});

test("explicit auto formatter preserves toolchain detection", () => {
  const source = [
    "version: 1",
    "extends: orb:typescript/pnpm",
    "hooks:",
    "  pre-commit:",
    "    formatter: auto",
  ].join("\n");
  assert.equal(planQualityGate(source, ["index.ts"]).formatter, "auto");
});

test("Rust presets reject automatic Node formatting", () => {
  assert.throws(
    () =>
      planQualityGate(
        "version: 1\nextends: orb:rust/cargo\nhooks:\n  pre-commit:\n    formatter: auto",
        ["README.md"],
      ),
    /INCOMPATIBLE_FORMATTER/,
  );
});

test("Oxc checks can be enabled explicitly", () => {
  for (const task of [
    "oxfmt-check",
    "oxlint",
    "oxlint-type-aware",
    "oxlint-type-check",
    "code-standards",
  ]) {
    const plan = planQualityGate(
      `version: 1
hooks:
  pre-commit:
    checks:
      quality:
        task: ${task}`,
      ["src/index.ts"],
    );
    assert.equal(plan.checks[0].task, task);
  }
});
