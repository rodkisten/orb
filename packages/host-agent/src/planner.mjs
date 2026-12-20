import { access, readFile } from "node:fs/promises";
import { join } from "node:path";

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function packageManifest(directory) {
  try {
    return JSON.parse(await readFile(join(directory, "package.json"), "utf8"));
  } catch {
    return null;
  }
}

function dependencies(manifest) {
  return {
    ...manifest?.dependencies,
    ...manifest?.devDependencies,
    ...manifest?.optionalDependencies,
  };
}

function nodeExec(manager, binary, args) {
  return manager === "pnpm"
    ? ["pnpm", "exec", binary, ...args]
    : ["npm", "exec", "--offline", "--", binary, ...args];
}

function script(manager, name) {
  return manager === "pnpm" ? ["pnpm", "run", name] : ["npm", "run", name];
}

function install(manager) {
  return manager === "pnpm"
    ? ["pnpm", "install", "--frozen-lockfile"]
    : ["npm", "ci"];
}

export async function inspectProject(directory) {
  const manifest = await packageManifest(directory);
  const pnpm = await exists(join(directory, "pnpm-lock.yaml"));
  const npm = await exists(join(directory, "package-lock.json"));
  const cargo = await exists(join(directory, "Cargo.toml"));
  const go = await exists(join(directory, "go.mod"));
  const manager = pnpm ? "pnpm" : npm ? "npm" : null;
  return {
    manifest,
    manager,
    cargo,
    go,
    scripts: manifest?.scripts ?? {},
    packages: dependencies(manifest),
  };
}

function oxfmtScripts(scripts) {
  for (const [write, check] of [
    ["format:ox", "format:ox:check"],
    ["format", "format:check"],
    ["fmt", "fmt:check"],
  ]) {
    if (
      scripts[write] &&
      scripts[check] &&
      /\b(?:oxfmt|rod-standards)\b/.test(scripts[write]) &&
      /\b(?:oxfmt|rod-standards)\b/.test(scripts[check])
    ) {
      return { write, check };
    }
  }
  return null;
}

function addNodeChecks(steps, context, mode = "all") {
  const { manager, scripts, packages } = context;
  if (!manager) return;
  steps.push({ name: manager + ":install", argv: install(manager) });

  if (mode === "manager") {
    if (scripts.typecheck)
      steps.push({ name: "typecheck", argv: script(manager, "typecheck") });
    if (scripts.test)
      steps.push({ name: manager + ":test", argv: script(manager, "test") });
    if (scripts.build)
      steps.push({ name: manager + ":build", argv: script(manager, "build") });
    return;
  }

  if (scripts.typecheck)
    steps.push({ name: "typecheck", argv: script(manager, "typecheck") });
  else if (packages.typescript)
    steps.push({
      name: "typecheck",
      argv: nodeExec(manager, "tsc", ["--noEmit"]),
    });

  if (
    packages["@rodkisten/code-standards"] &&
    ["lint:ox", "format:ox:check", "quality:check"].every(
      (name) => scripts[name],
    )
  ) {
    for (const name of ["lint:ox", "format:ox:check", "quality:check"]) {
      steps.push({ name, argv: script(manager, name) });
    }
    if (scripts.test)
      steps.push({ name: manager + ":test", argv: script(manager, "test") });
    return;
  }

  const ox = oxfmtScripts(scripts);
  if (scripts["format:check"] && ox?.check !== "format:check")
    steps.push({ name: "prettier", argv: script(manager, "format:check") });
  else if (packages.prettier)
    steps.push({
      name: "prettier",
      argv: nodeExec(manager, "prettier", ["--check", "."]),
    });

  if (packages.oxlint || String(scripts.lint ?? "").includes("oxlint"))
    steps.push({
      name: "oxlint",
      argv:
        scripts.lint && String(scripts.lint).includes("oxlint")
          ? script(manager, "lint")
          : nodeExec(manager, "oxlint", ["."]),
    });

  if (
    ox ||
    packages.oxfmt ||
    String(scripts["fmt:check"] ?? "").includes("oxfmt")
  )
    steps.push({
      name: "oxfmt",
      argv: ox
        ? script(manager, ox.check)
        : scripts["fmt:check"] && String(scripts["fmt:check"]).includes("oxfmt")
          ? script(manager, "fmt:check")
          : nodeExec(manager, "oxfmt", ["--check", "."]),
    });

  if (scripts.test)
    steps.push({ name: manager + ":test", argv: script(manager, "test") });
}

function cargoSteps(steps, build) {
  steps.push(
    { name: "cargo:fmt", argv: ["cargo", "fmt", "--all", "--", "--check"] },
    { name: "cargo:check", argv: ["cargo", "check", "--locked"] },
    { name: "cargo:test", argv: ["cargo", "test", "--locked"] },
  );
  if (build)
    steps.push({
      name: "cargo:build",
      argv: ["cargo", "build", "--release", "--locked"],
    });
}

function goSteps(steps, build) {
  steps.push(
    { name: "go:test", argv: ["go", "test", "./..."] },
    { name: "go:vet", argv: ["go", "vet", "./..."] },
  );
  if (build) steps.push({ name: "go:build", argv: ["go", "build", "./..."] });
}

export function createPlan(context, recipe) {
  if (recipe === "oxformat") recipe = "oxfmt";
  const steps = [];
  let producesBuild = false;
  const fixed = {
    "rust-test": ["cargo", "test", "--locked", "--workspace", "--all-features"],
    "rust-check": [
      "cargo",
      "check",
      "--locked",
      "--workspace",
      "--all-targets",
      "--all-features",
    ],
    "rust-clippy": [
      "cargo",
      "clippy",
      "--locked",
      "--workspace",
      "--all-targets",
      "--all-features",
      "--",
      "-D",
      "warnings",
    ],
    "rust-format": ["cargo", "fmt", "--all"],
    "rust-format-check": ["cargo", "fmt", "--all", "--", "--check"],
    "rust-build": ["cargo", "build", "--locked", "--workspace", "--release"],
    "go-test": ["go", "test", "./..."],
    "go-check": ["go", "vet", "./..."],
    "go-format": [
      "sh",
      "-c",
      'files=$(gofmt -l .) || exit 1; printf "%s" "$files"; test -z "$files"',
    ],
    "go-build": ["go", "build", "./..."],
    "python-test": ["python3", "-m", "pytest"],
    "python-check": ["python3", "-m", "ruff", "check", "."],
    "python-format": ["python3", "-m", "ruff", "format", "--check", "."],
    "bash-check": ["git", "ls-files", "-z", "*.sh", "*.bash"],
    "zsh-check": ["git", "ls-files", "-z", "*.zsh"],
    "standards-distribute": [
      "flock",
      "-n",
      "/home/rod/.local/state/code-standards-distribution.lock",
      "python3",
      "packages/code-standards/distribution/distribute.py",
      "--apply",
    ],
    "infisical-inspect": [
      "bash",
      "-o",
      "pipefail",
      "-c",
      [
        "set -eu",
        "container=rod-infisical",
        "command -v docker >/dev/null",
        "docker inspect \"$container\" --format 'image={{.Config.Image}} status={{.State.Status}}'",
        "docker inspect \"$container\" --format 'portBindings={{json .HostConfig.PortBindings}}'",
        "docker inspect \"$container\" --format 'networks={{json .NetworkSettings.Networks}}'",
        'docker inspect "$container" --format \'composeWorkingDir={{index .Config.Labels "com.docker.compose.project.working_dir"}}\'',
        'docker inspect "$container" --format \'composeFiles={{index .Config.Labels "com.docker.compose.project.config_files"}}\'',
        'docker port "$container" || true',
      ].join("; "),
    ],
  };
  if (recipe === "rust-verify") {
    if (!context.cargo) throw new Error("Cargo project not detected");
    return {
      steps: [
        { name: "rust-format", argv: fixed["rust-format-check"] },
        ...["rust-check", "rust-clippy", "rust-test"].map((name) => ({
          name,
          argv: fixed[name],
        })),
      ],
      producesBuild: false,
    };
  }
  if (recipe === "bash-check" || recipe === "zsh-check") {
    const shell = recipe === "bash-check" ? "bash" : "zsh";
    const patterns = shell === "bash" ? "'*.sh' '*.bash'" : "'*.zsh'";
    return {
      steps: [
        {
          name: recipe,
          argv: [
            "bash",
            "-o",
            "pipefail",
            "-c",
            "git ls-files -z -- " +
              patterns +
              " | xargs -0 -r -n1 " +
              shell +
              " -n --",
          ],
        },
      ],
      producesBuild: false,
    };
  }
  if (Object.hasOwn(fixed, recipe)) {
    if (recipe.startsWith("rust-") && !context.cargo)
      throw new Error("Cargo project not detected");
    if (recipe.startsWith("go-") && !context.go)
      throw new Error("Go project not detected");
    return {
      steps: [{ name: recipe, argv: fixed[recipe] }],
      producesBuild: recipe === "rust-build" || recipe === "go-build",
    };
  }
  if (recipe === "node-typecheck") return createPlan(context, "typecheck");
  if (recipe === "css-check") {
    if (!context.manager || !context.packages.stylelint)
      throw new Error("Stylelint not configured");
    return {
      steps: [
        {
          name: recipe,
          argv: nodeExec(context.manager, "stylelint", ["**/*.css"]),
        },
      ],
      producesBuild: false,
    };
  }
  if (recipe === "node-test" || recipe === "node-build") {
    const name = recipe.slice(5);
    if (!context.manager || !context.scripts[name])
      throw new Error("Node script not configured");
    return {
      steps: [{ name: recipe, argv: script(context.manager, name) }],
      producesBuild: name === "build",
    };
  }
  if (recipe === "update") return { steps, producesBuild };

  if (recipe === "typecheck") {
    if (!context.manager) throw new Error("No Node package manager detected");
    steps.push({
      name: context.manager + ":install",
      argv: install(context.manager),
    });
    if (context.scripts.typecheck)
      steps.push({
        name: "typecheck",
        argv: script(context.manager, "typecheck"),
      });
    else if (context.packages.typescript)
      steps.push({
        name: "typecheck",
        argv: nodeExec(context.manager, "tsc", ["--noEmit"]),
      });
    else throw new Error("No typecheck command available");
    return { steps, producesBuild };
  }

  if (recipe === "go-format-write" || recipe === "python-format-write") {
    const go = recipe === "go-format-write";
    if (go && !context.go) throw new Error("Go project not detected");
    return {
      steps: [
        {
          name: recipe,
          argv: go
            ? ["go", "fmt", "./..."]
            : ["python3", "-m", "ruff", "format", "."],
        },
        ...createPlan(context, go ? "go-format" : "python-format").steps,
        { name: "format:diff", argv: ["git", "diff", "--stat"] },
      ],
      producesBuild: false,
    };
  }

  if (recipe === "oxfmt-write" || recipe === "prettier-write") {
    const tool = recipe === "oxfmt-write" ? "oxfmt" : "prettier";
    const { manager, scripts, packages } = context;
    if (!manager) throw new Error("No Node package manager detected");
    const ox = tool === "oxfmt" ? oxfmtScripts(scripts) : null;
    const write = ox
      ? script(manager, ox.write)
      : packages[tool]
        ? nodeExec(manager, tool, tool === "oxfmt" ? ["."] : ["--write", "."])
        : null;
    if (!write) throw new Error(tool + " is not configured for writing");
    const check = ox
      ? script(manager, ox.check)
      : nodeExec(manager, tool, ["--check", "."]);
    return {
      steps: [
        { name: manager + ":install", argv: install(manager) },
        { name: recipe, argv: write },
        { name: tool + ":check", argv: check },
        { name: "format:diff", argv: ["git", "diff", "--stat"] },
      ],
      producesBuild: false,
    };
  }

  for (const tool of ["prettier", "oxlint", "oxfmt"]) {
    if (recipe !== tool) continue;
    if (!context.manager) throw new Error("No Node package manager detected");
    steps.push({
      name: context.manager + ":install",
      argv: install(context.manager),
    });
    const ox = tool === "oxfmt" ? oxfmtScripts(context.scripts) : null;
    if (ox) {
      steps.push({ name: tool, argv: script(context.manager, ox.check) });
      return { steps, producesBuild };
    }
    const centralizedScript = { oxlint: "lint:ox", oxfmt: "format:ox:check" }[
      tool
    ];
    if (
      context.packages["@rodkisten/code-standards"] &&
      centralizedScript &&
      context.scripts[centralizedScript]
    ) {
      steps.push({
        name: tool,
        argv: script(context.manager, centralizedScript),
      });
      return { steps, producesBuild };
    }
    if (tool === "prettier") {
      if (context.scripts["format:check"])
        steps.push({
          name: tool,
          argv: script(context.manager, "format:check"),
        });
      else if (context.packages.prettier)
        steps.push({
          name: tool,
          argv: nodeExec(context.manager, "prettier", ["--check", "."]),
        });
      else throw new Error("Prettier is not configured");
    } else if (tool === "oxlint") {
      if (
        context.scripts.lint &&
        String(context.scripts.lint).includes("oxlint")
      )
        steps.push({ name: tool, argv: script(context.manager, "lint") });
      else if (context.packages.oxlint)
        steps.push({
          name: tool,
          argv: nodeExec(context.manager, "oxlint", ["."]),
        });
      else throw new Error("Oxlint is not configured");
    } else {
      if (
        context.scripts["fmt:check"] &&
        String(context.scripts["fmt:check"]).includes("oxfmt")
      )
        steps.push({ name: tool, argv: script(context.manager, "fmt:check") });
      else if (context.packages.oxfmt)
        steps.push({
          name: tool,
          argv: nodeExec(context.manager, "oxfmt", ["--check", "."]),
        });
      else throw new Error("Oxfmt is not configured");
    }
    return { steps, producesBuild };
  }

  if (recipe === "cargo") {
    if (!context.cargo) throw new Error("Cargo project not detected");
    cargoSteps(steps, true);
    return { steps, producesBuild: true };
  }

  if (recipe === "go") {
    if (!context.go) throw new Error("Go project not detected");
    goSteps(steps, true);
    return { steps, producesBuild: true };
  }

  if (recipe === "npm" || recipe === "pnpm") {
    if (context.manager !== recipe)
      throw new Error(recipe + " project not detected");
    addNodeChecks(steps, context, "manager");
    producesBuild = Boolean(context.scripts.build);
    return { steps, producesBuild };
  }

  if (!["verify", "build"].includes(recipe))
    throw new Error("Unsupported recipe");
  addNodeChecks(steps, context);
  if (context.cargo) cargoSteps(steps, recipe === "build");
  if (context.go) goSteps(steps, recipe === "build");
  if (recipe === "build" && context.manager && context.scripts.build) {
    steps.push({
      name: context.manager + ":build",
      argv: script(context.manager, "build"),
    });
    producesBuild = true;
  }
  if (recipe === "build" && (context.cargo || context.go)) producesBuild = true;
  if (!steps.length) throw new Error("No supported toolchain detected");
  return { steps, producesBuild };
}
