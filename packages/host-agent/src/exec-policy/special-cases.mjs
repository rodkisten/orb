import { safePath } from "./tokens.mjs";

import { validateSubcommand } from "./subcommand.mjs";
const qualityInspectionPolicies = Object.freeze({
  oxlint: new Set([
    "--version",
    "--quiet",
    "--type-aware",
    "--type-check",
    "--deny-warnings",
    "--fix",
    "--fix-suggestions",
    "--no-ignore",
    "--help",
  ]),
  oxfmt: new Set([
    "--version",
    "--check",
    "--write",
    "--list-different",
    "--no-ignore",
    "--help",
  ]),
});

function validateQualityInspection(executable, args) {
  const flags = qualityInspectionPolicies[executable];

  if (!flags) return false;

  if (args.length === 1 && args[0] === "--version") {
    return true;
  }

  return args.every((arg) => {
    if (arg.startsWith("-")) return flags.has(arg);
    return safePath(arg);
  });
}

function validateNpmWorkspace(args) {
  return (
    args.length >= 4 &&
    ["--workspace", "-w"].includes(args[0]) &&
    /^@?[a-zA-Z0-9_-]+(?:[/.:-][a-zA-Z0-9_-]+)*$/.test(args[1]) &&
    !args[1].includes("..") &&
    args[2] === "run" &&
    validateSubcommand("npm", args.slice(2))
  );
}

function validateGitCommit(args) {
  if (args[0] !== "commit" || args[1] !== "-m" || !args[2]?.trim())
    return false;
  if (args.length < 5 || args[3] !== "--") return false;

  return args.slice(4).every((path) => !path.startsWith("-") && safePath(path));
}

function validateGitSpecial(args) {
  if (args[0] === "commit") return validateGitCommit(args);
  return (
    args.length === 2 &&
    ["stash", "worktree"].includes(args[0]) &&
    args[1] === "list"
  );
}

function validatePythonSpecial(args) {
  return args.length === 2 && args[0] === "-m" && args[1] === "pytest";
}

function validateCargoTest(args) {
  const allowed = new Set([
    "--nocapture",
    "--show-output",
    "--ignored",
    "--include-ignored",
    "--exact",
    "--list",
  ]);

  return args.length > 0 && args.every((arg) => allowed.has(arg));
}

function validateCargoClippy(args) {
  return (
    args.length === 2 &&
    ["-D", "-W", "-A"].includes(args[0]) &&
    /^[a-zA-Z0-9_:-]+$/.test(args[1])
  );
}

function validateCargoSpecial(args) {
  const separator = args.indexOf("--");

  if (separator <= 0) {
    return false;
  }

  const base = args.slice(0, separator);
  const forwarded = args.slice(separator + 1);

  if (!validateSubcommand("cargo", base)) {
    return false;
  }

  switch (base[0]) {
    case "test":
      return validateCargoTest(forwarded);
    case "clippy":
      return validateCargoClippy(forwarded);
    default:
      return false;
  }
}

export function validateDevelopmentSpecialCase(executable, args) {
  if (Object.hasOwn(qualityInspectionPolicies, executable)) {
    return validateQualityInspection(executable, args);
  }

  switch (executable) {
    case "npm":
      return validateNpmWorkspace(args);
    case "git":
      return validateGitSpecial(args);
    case "python3":
      return validatePythonSpecial(args);
    case "cargo":
      return validateCargoSpecial(args);
    default:
      return false;
  }
}
