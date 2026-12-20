import { readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

const namePattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const repositoryPattern = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/;
const recipes = new Set([
  "update",
  "verify",
  "build",
  "typecheck",
  "prettier",
  "oxlint",
  "oxfmt",
  "oxformat",
  "oxfmt-write",
  "prettier-write",
  "go-format-write",
  "python-format-write",
  "cargo",
  "rust-test",
  "rust-check",
  "rust-clippy",
  "rust-format",
  "rust-build",
  "rust-verify",
  "go-test",
  "go-check",
  "go-format",
  "go-build",
  "node-test",
  "node-build",
  "node-typecheck",
  "python-test",
  "python-check",
  "python-format",
  "bash-check",
  "zsh-check",
  "css-check",
  "go",
  "npm",
  "pnpm",
  "self-update",
  "runner-upgrade-request",
  "infisical-inspect",
  "standards-distribute",
  "browser-config",
  "prisma-config",
  "prisma-build",
  "prisma-start",
  "prisma-stop",
  "prisma-health",
  "prisma-logs",
  "prisma-capture-start",
  "prisma-capture-stop",
  "prisma-status",
  "prisma-network",
  "browser-build",
  "browser-start",
  "browser-stop",
  "browser-restart",
  "browser-health",
  "browser-logs",
  "browser-metrics",
]);

function within(root, directory) {
  const rel = relative(root, directory);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function readServiceConfig(env = process.env) {
  const port = Number(env.ORB_HOST_PORT ?? 8790);
  const data = env.ORB_HOST_DATA ?? "/home/rod/.local/share/orb-host-agent";
  const root = env.ORB_HOST_ROOT ?? "/home/rod/code";
  const projects =
    env.ORB_HOST_PROJECTS ?? "/home/rod/.config/orb-host-agent/projects.json";
  const token = env.ORB_HOST_TOKEN ?? "";
  const path =
    env.ORB_HOST_PATH ??
    "/home/rod/.nix-profile/bin:/home/rod/.local/bin:/home/rod/.local/share/pnpm:/usr/local/bin:/usr/bin:/bin";
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !isAbsolute(data) ||
    !isAbsolute(root) ||
    !isAbsolute(projects) ||
    token.length < 32 ||
    !path
  )
    throw new Error("Invalid host agent configuration");
  return { port, data, root: resolve(root), projects, token, path };
}

export async function loadProjects(filename, root) {
  const parsed = JSON.parse(await readFile(filename, "utf8"));
  if (!parsed || typeof parsed !== "object" || !parsed.projects)
    throw new Error("Invalid project registry");
  const projects = new Map();
  for (const [name, value] of Object.entries(parsed.projects)) {
    if (!namePattern.test(name) || !value || typeof value !== "object")
      throw new Error("Invalid project entry");
    const directory = resolve(String(value.directory ?? ""));
    const repository = String(value.repository ?? "");
    const branch = String(value.branch ?? "main");
    if (
      !isAbsolute(directory) ||
      !within(root, directory) ||
      !repositoryPattern.test(repository) ||
      !/^[A-Za-z0-9_./-]{1,200}$/.test(branch)
    )
      throw new Error("Unsafe project configuration: " + name);
    const projectEnv = value.env ?? { provider: "none" };
    if (!["none", "infisical"].includes(projectEnv.provider ?? "none"))
      throw new Error("Unsupported environment provider: " + name);
    if (
      projectEnv.provider === "infisical" &&
      (!String(projectEnv.projectId ?? "") ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(String(projectEnv.environment ?? "")) ||
        !String(projectEnv.path ?? "/").startsWith("/"))
    )
      throw new Error("Invalid Infisical configuration: " + name);
    const artifacts = Array.isArray(value.artifacts)
      ? value.artifacts.map(String)
      : [];
    for (const artifact of artifacts) {
      if (
        !artifact ||
        isAbsolute(artifact) ||
        relative(".", artifact).startsWith("..")
      )
        throw new Error("Unsafe artifact path: " + name);
    }
    projects.set(name, {
      name,
      directory,
      repository,
      branch,
      env: {
        provider: projectEnv.provider ?? "none",
        projectId: projectEnv.projectId
          ? String(projectEnv.projectId)
          : undefined,
        environment: projectEnv.environment
          ? String(projectEnv.environment)
          : undefined,
        path: projectEnv.path ? String(projectEnv.path) : "/",
        domain: projectEnv.domain ? String(projectEnv.domain) : undefined,
      },
      artifacts,
    });
  }
  if (!projects.size) throw new Error("Project registry is empty");
  return projects;
}

export function assertJobInput(input, projects) {
  if (!input || typeof input !== "object") throw new Error("Invalid input");
  const project = String(input.project ?? "");
  const recipe = String(input.recipe ?? "");
  if (!projects.has(project)) throw new Error("Project not allowed");
  if (!recipes.has(recipe)) throw new Error("Recipe not allowed");
  if (
    (["runner-upgrade-request", "infisical-inspect"].includes(recipe) ||
      recipe.startsWith("browser-") ||
      recipe.startsWith("prisma-")) &&
    projects.get(project)?.repository !== "rodkisten/orb"
  )
    throw new Error(recipe + " requires the Orb project");
  if (
    recipe === "standards-distribute" &&
    (projects.get(project)?.repository !== "rodkisten/github" ||
      projects.get(project)?.branch !== "main" ||
      (input.mode ?? "synced") !== "synced")
  )
    throw new Error("Distribution requires synced rodkisten/github main");
  const mode = input.mode ?? "synced";
  if (!["local", "synced"].includes(mode))
    throw new Error("Invalid checkout mode");
  if (
    mode === "local" &&
    (["update", "self-update", "runner-upgrade-request"].includes(recipe) ||
      recipe.startsWith("browser-") ||
      recipe.startsWith("prisma-"))
  )
    throw new Error("Administrative recipes require synced mode");
  return mode === "synced" ? { project, recipe } : { project, recipe, mode };
}

export const supportedRecipes = Object.freeze([...recipes]);
