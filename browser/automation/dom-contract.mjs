import { selectors, SELECTOR_VERSION } from "./selector-registry.mjs";

export function normalizeDomContract(input) {
  const counts = {};

  for (const key of Object.keys(selectors)) {
    const value = input?.[key];

    counts[key] =
      Number.isSafeInteger(value) && value >= 0 ? Math.min(value, 1000) : null;
  }

  return {
    version: 1,
    selectorVersion: SELECTOR_VERSION,
    counts,
  };
}

export function structuralSignature(contract) {
  const normalized = normalizeDomContract(contract?.counts);

  return {
    version: normalized.version,
    selectorVersion: normalized.selectorVersion,

    markers: Object.fromEntries(
      Object.entries(normalized.counts).map(([key, value]) => [
        key,
        value === null ? null : value > 0,
      ]),
    ),
  };
}
