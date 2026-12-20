import {
  isDevelopmentTool,
  isReservedManagerCommand,
  validateDevelopmentTool,
} from "./exec-policy/development-tools.mjs";
import {
  RUNTIME_EXECUTABLES,
  SUBCOMMAND_EXECUTABLES,
  INSPECTION_EXECUTABLES,
} from "./exec-policy/inventory.mjs";

import { validateRuntime } from "./exec-policy/runtime.mjs";

import { validateSubcommand } from "./exec-policy/subcommand.mjs";

import { validateInspection } from "./exec-policy/inspection.mjs";

import { validateDevelopmentSpecialCase } from "./exec-policy/special-cases.mjs";

export {
  RUNTIME_EXECUTABLES,
  SUBCOMMAND_EXECUTABLES,
  INSPECTION_EXECUTABLES,
  HOST_EXECUTABLES,
} from "./exec-policy/inventory.mjs";

export { safePath } from "./exec-policy/tokens.mjs";

const runtimeSet = new Set(RUNTIME_EXECUTABLES);
const subcommandSet = new Set(SUBCOMMAND_EXECUTABLES);
const inspectionSet = new Set(INSPECTION_EXECUTABLES);
const encoder = new TextEncoder();

function hasControlCharacters(value) {
  for (const character of value) {
    const code = character.charCodeAt(0);

    if (code < 32 || code === 127) {
      return true;
    }
  }

  return false;
}

function validateArgument(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    encoder.encode(value).length <= 2048 &&
    !hasControlCharacters(value)
  );
}

function validateEnvelope(argv) {
  return (
    Array.isArray(argv) &&
    argv.length > 0 &&
    argv.length <= 64 &&
    argv.every(validateArgument)
  );
}

function isVersionQuery(executable, args) {
  return (
    ["node", "cargo"].includes(executable) &&
    args.length === 1 &&
    args[0] === "--version"
  );
}

export function validateHostExecArgv(argv) {
  if (!validateEnvelope(argv)) {
    return false;
  }

  const [executable, ...args] = argv;

  if (isDevelopmentTool(executable)) {
    return validateDevelopmentTool(executable, args);
  }

  if (validateDevelopmentTool(executable, args)) {
    return true;
  }

  if (isReservedManagerCommand(executable, args)) {
    return false;
  }

  if (executable.includes("/") || executable.includes("\\")) {
    return false;
  }

  if (isVersionQuery(executable, args)) {
    return true;
  }

  if (validateDevelopmentSpecialCase(executable, args)) {
    return true;
  }

  if (runtimeSet.has(executable)) {
    return validateRuntime(executable, args);
  }

  if (subcommandSet.has(executable)) {
    return validateSubcommand(executable, args);
  }

  if (inspectionSet.has(executable)) {
    return validateInspection(executable, args);
  }

  return false;
}
