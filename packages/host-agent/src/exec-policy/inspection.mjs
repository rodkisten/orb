import { inspectionPolicies } from "./inspection-rules.mjs";

import { safePath, isSafePattern } from "./tokens.mjs";

import { validateFlag } from "./flags.mjs";

function validatePattern(arg) {
  return (
    !arg.startsWith("/") &&
    !arg.startsWith("~") &&
    !arg.split("/").includes("..") &&
    isSafePattern(arg)
  );
}

function validateInspectionPosition(policy, arg) {
  if (arg.includes("`") || arg.includes("$(")) {
    return false;
  }

  if (policy.allowPositional && safePath(arg)) {
    return true;
  }

  return policy.allowPattern && validatePattern(arg);
}

export function validateInspection(executable, args) {
  const policy = inspectionPolicies[executable];

  if (!policy || args.length > policy.maxArgs) {
    return false;
  }

  if (["jq", "yq"].includes(executable) && args.length < 2) {
    return false;
  }

  return args.every((arg) => {
    if (arg.startsWith("-")) {
      return validateFlag(arg, policy.flags);
    }

    return validateInspectionPosition(policy, arg);
  });
}
