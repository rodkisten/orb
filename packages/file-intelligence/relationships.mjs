const weights = Object.freeze({
  import: 100,
  dependent: 100,
  test: 100,
  commit: 95,
  pull_request: 95,
  issue: 90,
  rename: 100,
  co_change: 65,
  convention: 45,
  reference: 35,
});

/** Rank adapter-provided evidence without inventing relationships. */
export function rankRelationships(evidence) {
  const targets = new Map();
  for (const item of evidence) {
    if (!item.target || !Object.hasOwn(weights, item.kind)) continue;
    const confirmed =
      item.verified === true &&
      !["co_change", "convention", "reference"].includes(item.kind);
    const key = JSON.stringify([item.targetType ?? "file", item.target]);
    const entry = targets.get(key) ?? {
      target: item.target,
      targetType: item.targetType ?? "file",
      score: 0,
      confirmed: false,
      evidence: [],
    };
    const normalized = { ...item, confirmed };
    if (
      !entry.evidence.some(
        (value) => JSON.stringify(value) === JSON.stringify(normalized),
      )
    ) {
      entry.evidence.push(normalized);
    }
    entry.confirmed ||= confirmed;
    entry.score = Math.max(
      entry.score,
      confirmed ? weights[item.kind] : Math.min(65, weights[item.kind]),
    );
    targets.set(key, entry);
  }
  return [...targets.values()].sort(
    (a, b) => b.score - a.score || a.target.localeCompare(b.target),
  );
}
