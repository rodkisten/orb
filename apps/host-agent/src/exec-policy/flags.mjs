import { isSafeScalarToken } from './tokens.mjs';

export function validateFlag(arg, flags, extra = []) {
  const separator = arg.indexOf('=');

  const base = separator === -1 ? arg : arg.slice(0, separator);

  if (!flags.has(arg) && !flags.has(base) && !extra.includes(base)) {
    return false;
  }

  return separator === -1 || isSafeScalarToken(arg.slice(separator + 1));
}

export function validatePositional(arg, safePath) {
  return safePath(arg) || isSafeScalarToken(arg);
}
