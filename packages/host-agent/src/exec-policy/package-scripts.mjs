import { subcommandPolicies } from "./subcommand-rules.mjs";
const scriptShorthandManagers = new Set(["pnpm", "yarn"]);

const reservedPackageCommands = new Set([
  "add",
  "install",
  "i",
  "remove",
  "rm",
  "uninstall",
  "update",
  "upgrade",
  "up",
  "publish",
  "unpublish",
  "exec",
  "dlx",
  "create",
  "init",
  "config",
  "setup",
  "env",
  "self-update",
  "store",
  "link",
  "unlink",
  "import",
  "patch",
  "patch-commit",
  "deploy",
  "rebuild",
  "fetch",
  "prune",
  "login",
  "logout",
  "owner",
  "token",
  "pack",
  "plugin",
  "set",
  "install-test",
  "dedupe",
  "approve-builds",
  "ignored-builds",
  "audit",
  "list",
  "ls",
  "why",
  "outdated",
  "info",
  "help",
  "completion",
]);

export function normalizePackageScript(executable, args) {
  if (!scriptShorthandManagers.has(executable)) return args;
  if (args.length === 0) return args;

  const [name, ...rest] = args;

  if (subcommandPolicies[executable]?.allowedSubcommands.has(name)) {
    return args;
  }

  if (reservedPackageCommands.has(name)) return args;

  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(name)) {
    return args;
  }

  return ["run", name, ...rest];
}

// Workspace selectors are parsed separately from script names.
// Keep package operations and script arguments under the existing policy.
export function validatePnpmWorkspaceScript(args, validateSubcommand) {
  let index = 0;
  let selectors = 0;

  const switches = new Set([
    "-r",
    "--recursive",
    "--if-present",
    "--silent",
    "-w",
    "--workspace-root",
  ]);

  const validFilter = (value) =>
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 256 &&
    /^@?[a-zA-Z0-9_-]+(?:[/.:-][a-zA-Z0-9_-]+)*$/.test(value) &&
    !value.includes("..");

  while (index < args.length) {
    const arg = args[index];

    if (switches.has(arg)) {
      selectors++;
      index++;
      continue;
    }

    if (arg === "--filter" || arg === "-F") {
      if (!validFilter(args[index + 1])) return false;
      selectors++;
      index += 2;
      continue;
    }

    if (arg.startsWith("--filter=")) {
      if (!validFilter(arg.slice("--filter=".length))) return false;
      selectors++;
      index++;
      continue;
    }

    break;
  }

  if (selectors === 0) return false;

  const rest = args.slice(index);

  if (rest[0] === "run") rest.shift();

  const [name, ...scriptArgs] = rest;

  if (
    !name ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(name) ||
    reservedPackageCommands.has(name)
  ) {
    return false;
  }

  return validateSubcommand("pnpm", ["run", name, ...scriptArgs]);
}
