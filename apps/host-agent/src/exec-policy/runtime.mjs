import { runtimePolicies } from './runtime-rules.mjs';

import { developmentRuntimeFlags } from './development-rules.mjs';

import { safePath, isSafeScalarToken } from './tokens.mjs';

import { validateFlag } from './flags.mjs';

function isVersionQuery(args, policy, extra) {
  return (
    args.length === 1 &&
    args[0] === '--version' &&
    (policy.flags.has('--version') || extra.includes('--version'))
  );
}

function validateRuntimePosition(arg, policy, foundScript) {
  if (foundScript) {
    return safePath(arg) || isSafeScalarToken(arg);
  }

  if (policy.requireScriptFirst) {
    return safePath(arg);
  }

  return policy.flags.has(arg) || safePath(arg);
}

function isScriptFlag(executable, arg, foundScript) {
  return foundScript && executable === 'zsh' && arg === '--env';
}

export function validateRuntime(executable, args) {
  const policy = runtimePolicies[executable];

  if (!policy || args.length > policy.maxArgs) {
    return false;
  }

  const extra = developmentRuntimeFlags[executable] ?? [];

  if (isVersionQuery(args, policy, extra)) {
    return true;
  }

  let foundScript = false;

  for (const arg of args) {
    if (isScriptFlag(executable, arg, foundScript)) {
      continue;
    }

    if (arg.startsWith('-')) {
      if (!validateFlag(arg, policy.flags, extra)) {
        return false;
      }

      continue;
    }

    if (!validateRuntimePosition(arg, policy, foundScript)) {
      return false;
    }

    if (policy.requireScriptFirst) {
      foundScript = true;
    }
  }

  return !policy.requireScriptFirst || foundScript;
}
