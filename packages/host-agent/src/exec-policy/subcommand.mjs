import { subcommandPolicies } from "./subcommand-rules.mjs";

import { developmentSubcommandFlags } from "./development-rules.mjs";

import {
  normalizePackageScript,
  validatePnpmWorkspaceScript,
} from "./package-scripts.mjs";

import { safePath, isSafeScalarToken } from "./tokens.mjs";

import { validateFlag } from "./flags.mjs";

const packageManagers = new Set(["npm", "pnpm", "yarn"]);

const gitListingFlags = new Set([
  "-l",
  "--list",
  "-a",
  "--all",
  "-r",
  "--remotes",
  "-v",
  "--verbose",
  "--contains",
]);

function isGitListing(executable, subcommand) {
  return executable === "git" && ["branch", "tag"].includes(subcommand);
}

function validateGitListing(subcommand, args) {
  return args.every((arg) => {
    if (subcommand === "tag" && ["-a", "--all"].includes(arg)) {
      return false;
    }

    return gitListingFlags.has(arg);
  });
}

function normalizeArguments(executable, subcommand, args) {
  if (packageManagers.has(executable) && subcommand === "run") {
    return args.filter((arg) => arg !== "--");
  }

  return args;
}

function validateArguments(executable, policy, args) {
  const extra = developmentSubcommandFlags[executable] ?? [];

  return args.every((arg, index) => {
    if (index === 0 && policy.nestedSubcommands?.has(arg)) {
      return true;
    }

    if (arg.startsWith("-")) {
      return validateFlag(arg, policy.flags, extra);
    }

    return safePath(arg) || isSafeScalarToken(arg);
  });
}

function isWorkspaceScript(executable, args) {
  return (
    executable === "pnpm" &&
    args[0]?.startsWith("-") &&
    validatePnpmWorkspaceScript(args, validateSubcommand)
  );
}

export function validateSubcommand(executable, args) {
  if (isWorkspaceScript(executable, args)) {
    return true;
  }

  const normalized = normalizePackageScript(executable, args);
  const policy = subcommandPolicies[executable];

  if (
    !policy ||
    normalized.length === 0 ||
    normalized.length > policy.maxArgs
  ) {
    return false;
  }

  if (normalized.length === 1 && normalized[0] === "--version") {
    return true;
  }

  const [subcommand, ...raw] = normalized;

  if (!policy.allowedSubcommands.has(subcommand)) {
    return false;
  }

  const rest = normalizeArguments(executable, subcommand, raw);

  if (isGitListing(executable, subcommand)) {
    return validateGitListing(subcommand, rest);
  }

  return validateArguments(executable, policy, rest);
}
