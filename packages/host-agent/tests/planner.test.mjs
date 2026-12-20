import test from "node:test";
import assert from "node:assert/strict";
import { createPlan } from "../src/planner.mjs";

const nodeContext = {
  manager: "pnpm",
  cargo: false,
  go: false,
  scripts: {
    typecheck: "tsc --noEmit",
    test: "node --test",
    build: "vite build",
  },
  packages: {
    prettier: "3",
    oxlint: "1",
    oxfmt: "1",
    typescript: "5",
  },
};

test("build recipe verifies Node before building", () => {
  const plan = createPlan(nodeContext, "build");
  assert.equal(plan.producesBuild, true);
  assert.deepEqual(
    plan.steps.map((step) => step.name),
    [
      "pnpm:install",
      "typecheck",
      "prettier",
      "oxlint",
      "oxfmt",
      "pnpm:test",
      "pnpm:build",
    ],
  );
});

test("cargo recipe includes format, check, test and release build", () => {
  const plan = createPlan(
    { manager: null, cargo: true, go: false, scripts: {}, packages: {} },
    "cargo",
  );
  assert.equal(plan.producesBuild, true);
  assert.deepEqual(
    plan.steps.map((step) => step.name),
    ["cargo:fmt", "cargo:check", "cargo:test", "cargo:build"],
  );
});

test("go recipe verifies before build", () => {
  const plan = createPlan(
    { manager: null, cargo: false, go: true, scripts: {}, packages: {} },
    "go",
  );
  assert.deepEqual(
    plan.steps.map((step) => step.name),
    ["go:test", "go:vet", "go:build"],
  );
});

test("explicit formatter recipe fails when tool is absent", () => {
  assert.throws(
    () =>
      createPlan(
        { manager: "npm", cargo: false, go: false, scripts: {}, packages: {} },
        "oxfmt",
      ),
    /not configured/,
  );
});

test("oxformat recipe alias maps to the oxfmt CLI", () => {
  assert.deepEqual(
    createPlan(nodeContext, "oxformat"),
    createPlan(nodeContext, "oxfmt"),
  );
});

test("rust-format mutates while rust-verify only checks formatting", () => {
  const context = { ...nodeContext, cargo: true };
  const format = createPlan(context, "rust-format");
  const verify = createPlan(context, "rust-verify");
  assert.deepEqual(format.steps[0].argv, ["cargo", "fmt", "--all"]);
  assert.deepEqual(verify.steps[0].argv, [
    "cargo",
    "fmt",
    "--all",
    "--",
    "--check",
  ]);
});

test("granular Rust verification does not build", () => {
  const plan = createPlan({ ...nodeContext, cargo: true }, "rust-verify");
  assert.equal(plan.producesBuild, false);
  assert.deepEqual(
    plan.steps.map((s) => s.name),
    ["rust-format", "rust-check", "rust-clippy", "rust-test"],
  );
});
test("granular recipes select one operation", () => {
  for (const recipe of [
    "rust-test",
    "rust-check",
    "rust-clippy",
    "rust-format",
    "rust-build",
    "go-test",
    "go-check",
    "go-format",
    "go-build",
    "node-test",
    "node-build",
    "python-test",
    "python-check",
    "python-format",
    "bash-check",
    "zsh-check",
    "css-check",
  ]) {
    const plan = createPlan(
      {
        ...nodeContext,
        cargo: true,
        go: true,
        packages: { ...nodeContext.packages, stylelint: "1" },
      },
      recipe,
    );
    assert.equal(plan.steps.length, 1, recipe);
  }
});

test("infisical inspection exposes topology but never container secrets", () => {
  const plan = createPlan(nodeContext, "infisical-inspect");
  assert.equal(plan.producesBuild, false);
  assert.equal(plan.steps.length, 1);
  const command = plan.steps[0].argv.join(" ");
  assert.match(command, /rod-infisical/);
  assert.match(command, /PortBindings/);
  assert.match(command, /compose\.project\.config_files/);
  assert.doesNotMatch(command, /Config\.Env|printenv|docker exec/);
});

test("verify uses centralized standards without duplicate legacy tools", () => {
  for (const manager of ["npm", "pnpm"]) {
    const context = {
      ...nodeContext,
      manager,
      packages: {
        ...nodeContext.packages,
        "@rodkisten/code-standards": "0.4.0",
      },
      scripts: {
        ...nodeContext.scripts,
        "lint:ox": "rod-standards lint .",
        "format:ox:check": "rod-standards format --check .",
        "quality:check": "rod-standards . --full",
      },
    };
    const plan = createPlan(context, "verify");
    assert.deepEqual(
      plan.steps.map((s) => s.name),
      [
        manager + ":install",
        "typecheck",
        "lint:ox",
        "format:ox:check",
        "quality:check",
        manager + ":test",
      ],
    );
    assert.deepEqual(createPlan(context, "oxlint").steps[1].argv, [
      manager,
      "run",
      "lint:ox",
    ]);
    assert.deepEqual(createPlan(context, "oxfmt").steps[1].argv, [
      manager,
      "run",
      "format:ox:check",
    ]);
  }
});

test("partial standards configuration preserves legacy checks", () => {
  const context = {
    ...nodeContext,
    packages: { ...nodeContext.packages, "@rodkisten/code-standards": "0.4.0" },
    scripts: {
      ...nodeContext.scripts,
      "quality:check": "rod-standards . --full",
    },
  };
  assert.ok(
    createPlan(context, "verify").steps.some((s) => s.name === "oxlint"),
  );
});

test("Oxfmt recipes honor project format configuration consistently", () => {
  for (const manager of ["pnpm", "npm"]) {
    const context = {
      ...nodeContext,
      manager,
      scripts: {
        ...nodeContext.scripts,
        format: "oxfmt -c oxfmt.config.mjs .",
        "format:check": "oxfmt -c oxfmt.config.mjs --check .",
      },
    };
    const write = createPlan(context, "oxfmt-write");
    assert.deepEqual(write.steps[1].argv, [manager, "run", "format"]);
    assert.deepEqual(write.steps[2].argv, [manager, "run", "format:check"]);
    assert.deepEqual(
      createPlan(context, "oxfmt").steps[1].argv,
      write.steps[2].argv,
    );
    const checks = createPlan(context, "verify").steps.filter(
      (step) => step.name === "oxfmt",
    );
    assert.equal(checks.length, 1);
    assert.deepEqual(checks[0].argv, write.steps[2].argv);
  }
});

test("explicit write recipes preserve check-only recipes", () => {
  const context = {
    ...nodeContext,
    go: true,
    packages: { ...nodeContext.packages, "@rodkisten/code-standards": "main" },
    scripts: {
      ...nodeContext.scripts,
      "format:ox": "rod-standards format -c .oxfmtrc.json",
      "format:ox:check": "rod-standards format -c .oxfmtrc.json --check",
    },
  };
  assert.deepEqual(createPlan(context, "oxfmt-write").steps[1].argv, [
    "pnpm",
    "run",
    "format:ox",
  ]);
  assert.deepEqual(createPlan(context, "oxfmt-write").steps[2].argv, [
    "pnpm",
    "run",
    "format:ox:check",
  ]);
  assert.deepEqual(createPlan(context, "prettier-write").steps[1].argv, [
    "pnpm",
    "exec",
    "prettier",
    "--write",
    ".",
  ]);
  assert.deepEqual(createPlan(context, "go-format-write").steps[0].argv, [
    "go",
    "fmt",
    "./...",
  ]);
  assert.deepEqual(createPlan(context, "python-format-write").steps[0].argv, [
    "python3",
    "-m",
    "ruff",
    "format",
    ".",
  ]);
  assert.ok(
    createPlan(context, "python-format").steps[0].argv.includes("--check"),
  );
});
