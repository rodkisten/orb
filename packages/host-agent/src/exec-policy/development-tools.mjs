import { safePath } from "./tokens.mjs";

export const DEVELOPMENT_TOOLS = Object.freeze([
  "oxlint",
  "oxfmt",
  "oxformat",
  "eslint",
  "prettier",
  "biome",
  "tsc",
  "tsgo",
  "vitest",
  "jest",
  "vite",
  "wrangler",
  "rollup",
  "rolldown",
  "esbuild",
  "tsup",
  "tsdown",
  "tailwindcss",
  "stylelint",
  "markdownlint",
  "knip",
  "depcheck",
  "publint",
  "attw",
  "svelte-check",
  "vue-tsc",
  "astro",
  "next",
  "turbo",
  "nx",
]);

const tools = new Set(DEVELOPMENT_TOOLS);

const managers = new Set(["pnpm", "npm", "yarn"]);

const scriptName = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/;

const reserved = new Set([
  "i",
  "rm",
  "uninstall",
  "up",
  "upgrade-interactive",
  "dedupe",
  "approve-builds",
  "ignored-builds",
  "patch-commit",
  "completion",
  "plugin",
  "set",
  "install-test",
  "ci",
  "clean-install",
  "reexec",

  "install",
  "add",
  "remove",
  "update",
  "upgrade",
  "publish",
  "unpublish",
  "config",
  "exec",
  "dlx",
  "create",
  "init",
  "setup",
  "env",
  "store",
  "link",
  "unlink",
  "login",
  "logout",
  "token",
  "owner",
  "self-update",
  "deploy",
  "rebuild",
  "fetch",
  "prune",
  "audit",
  "list",
  "ls",
  "why",
  "outdated",
  "info",
  "help",
  "pack",
  "patch",
  "import",
  "run",
  "run-script",
]);

function safeDevelopmentArgument(value) {
  if (value.includes("`") || value.includes("$(") || value.includes("\\")) {
    return false;
  }

  const candidate = value.startsWith("-")
    ? value.includes("=")
      ? value.slice(value.indexOf("=") + 1)
      : ""
    : value;

  if (
    candidate.startsWith("/") ||
    candidate.startsWith("~") ||
    candidate.split("/").includes("..")
  ) {
    return false;
  }

  return true;
}

function toolName(executable) {
  if (tools.has(executable)) {
    return executable;
  }

  const match = executable.match(
    /^(?:\.\/)?(?:[a-zA-Z0-9_.-]+\/)*node_modules\/\.bin\/([a-zA-Z0-9_.-]+)$/,
  );

  if (match && safePath(executable) && tools.has(match[1])) {
    return match[1];
  }

  return null;
}

function validateTool(executable, args) {
  const name = toolName(executable);

  if (!name) {
    return false;
  }

  if (!args.every(safeDevelopmentArgument)) {
    return false;
  }

  // Deployment and account administration retain
  // their dedicated execution paths.
  if (
    name === "wrangler" &&
    args.length > 0 &&
    !["--version", "-v", "--help", "-h", "types"].includes(args[0])
  ) {
    return false;
  }

  return true;
}

function stripWorkspaceSelectors(args) {
  let index = 0;

  while (index < args.length) {
    const arg = args[index];

    if (
      [
        "-r",
        "--recursive",
        "-w",
        "--workspace-root",
        "--workspaces",
        "--if-present",
        "--silent",
      ].includes(arg)
    ) {
      index++;
      continue;
    }

    if (["--filter", "-F", "--workspace"].includes(arg)) {
      const value = args[index + 1];

      if (!value || value.startsWith("-") || !safeDevelopmentArgument(value)) {
        return null;
      }

      index += 2;
      continue;
    }

    if (arg.startsWith("--filter=") || arg.startsWith("--workspace=")) {
      if (!safeDevelopmentArgument(arg)) {
        return null;
      }

      index++;
      continue;
    }

    break;
  }

  return args.slice(index);
}

function validateManager(manager, args) {
  const rest = stripWorkspaceSelectors(args);

  if (!rest || rest.length === 0) {
    return false;
  }

  const [command, ...forwarded] = rest;

  if (command === "exec") {
    const toolArgs = forwarded[0] === "--" ? forwarded.slice(1) : forwarded;

    const [executable, ...params] = toolArgs;

    return Boolean(executable && validateTool(executable, params));
  }

  if (command === "run" || command === "run-script") {
    const [name, ...params] = forwarded;

    return Boolean(
      name && scriptName.test(name) && params.every(safeDevelopmentArgument),
    );
  }

  if (manager !== "npm" && !reserved.has(command) && scriptName.test(command)) {
    return forwarded.every(safeDevelopmentArgument);
  }

  return false;
}

export function validateDevelopmentTool(executable, args) {
  if (managers.has(executable)) {
    return validateManager(executable, args);
  }

  return validateTool(executable, args);
}

export function isDevelopmentTool(executable) {
  return toolName(executable) !== null;
}

export function isReservedManagerCommand(executable, args) {
  if (!managers.has(executable)) {
    return false;
  }

  const rest = stripWorkspaceSelectors(args);

  if (!rest || rest.length === 0) {
    return false;
  }

  return reserved.has(rest[0]);
}
