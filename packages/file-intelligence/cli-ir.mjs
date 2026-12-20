/** Consolidate discovery evidence without promoting guesses into a parser contract. */
export function buildCliIR(discovery) {
  const groups = new Map();
  for (const item of discovery.evidence) {
    if (item.kind === "argv-source") continue;
    const kind = item.kind === "command-candidate" ? "command" : "option";
    const key = kind + ":" + item.name;
    const group = groups.get(key) ?? {
      kind,
      name: item.name,
      types: new Set(),
      evidence: [],
    };
    if (item.valueType !== "unknown") group.types.add(item.valueType);
    group.evidence.push(...item.evidence);
    groups.set(key, group);
  }
  const entries = [...groups.values()]
    .map(({ types, ...group }) => ({
      ...group,
      valueType: types.size === 1 ? [...types][0] : "unknown",
      confidence: types.size > 1 ? "ambiguous" : "inferred",
      required: null,
      scope: null,
      delegated: true,
    }))
    .sort(
      (a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name),
    );
  return {
    version: 1,
    path: discovery.path,
    entries,
    warnings: discovery.warnings,
    complete: false,
    safeToRewrite: false,
  };
}
