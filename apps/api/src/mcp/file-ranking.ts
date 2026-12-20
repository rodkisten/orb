export type FileEvidence = {
  kind: "import" | "dependent" | "test" | "convention" | "co_change";
  distance?: number;
  via?: string[];
  commits?: string[];
  verified: boolean;
};
type GraphEntry = {
  path: string;
  distance?: number;
  via?: string[];
  confirmed?: boolean;
};
export function rankFiles(input: {
  dependencies?: GraphEntry[];
  dependents?: GraphEntry[];
  tests?: GraphEntry[];
  historicalCoChanges?: { target: string; commits: string[] }[];
}) {
  const files = new Map<
    string,
    {
      target: string;
      score: number;
      confirmed: boolean;
      evidence: FileEvidence[];
    }
  >();
  function add(target: string, score: number, evidence: FileEvidence) {
    if (!target) return;
    const entry = files.get(target) ?? {
      target,
      score: 0,
      confirmed: false,
      evidence: [],
    };
    entry.score = Math.max(entry.score, score);
    entry.confirmed ||= evidence.verified;
    entry.evidence.push(evidence);
    files.set(target, entry);
  }
  for (const [kind, entries] of [
    ["import", input.dependencies],
    ["dependent", input.dependents],
    ["test", input.tests],
  ] as const) {
    for (const entry of entries ?? []) {
      const verified = kind !== "test" || entry.confirmed === true;
      const distance = Math.max(1, entry.distance ?? 1);
      add(entry.path, verified ? Math.max(70, 100 - (distance - 1) * 7) : 40, {
        kind: verified ? kind : "convention",
        distance: entry.distance,
        via: entry.via,
        verified,
      });
    }
  }
  for (const entry of input.historicalCoChanges ?? []) {
    const commits = [...new Set(entry.commits)];
    add(entry.target, Math.min(65, 35 + commits.length * 5), {
      kind: "co_change",
      commits,
      verified: false,
    });
  }
  return [...files.values()].sort(
    (a, b) => b.score - a.score || a.target.localeCompare(b.target),
  );
}
