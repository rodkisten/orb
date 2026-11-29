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
    ...(manifest?.dependencies ?? {}),
    ...(manifest?.devDependencies ?? {}),
    ...(manifest?.optionalDependencies ?? {}),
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

  if (scripts["format:check"])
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

  if (packages.oxfmt || String(scripts["fmt:check"] ?? "").includes("oxfmt"))
    steps.push({
      name: "oxfmt",
      argv:
        scripts["fmt:check"] && String(scripts["fmt:check"]).includes("oxfmt")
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

  for (const tool of ["prettier", "oxlint", "oxfmt"]) {
    if (recipe !== tool) continue;
    if (!context.manager) throw new Error("No Node package manager detected");
    steps.push({
      name: context.manager + ":install",
      argv: install(context.manager),
    });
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
