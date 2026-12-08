import type { FileEdge } from "./types";

export interface RankFilesInput {
  dependencies?: FileEdge[] | null;
  dependents?: FileEdge[] | null;
  tests?: string[] | null;
  historicalCoChanges?: Array<{ target: string; commits: string[] }> | null;
}

export interface RankedFile {
  path: string;
  score: number;
  reasons: string[];
  locations?: Array<{ line: number; endLine: number; snippet?: string }>;
}

export function rankFiles(input: RankFilesInput): RankedFile[] {
  const scores = new Map<
    string,
    {
      score: number;
      reasons: Set<string>;
      locations: Array<{ line: number; endLine: number; snippet?: string }>;
    }
  >();

  function add(
    path: string,
    points: number,
    reason: string,
    locations?: Array<{ line: number; endLine: number; snippet?: string }>,
  ) {
    const entry = scores.get(path) ?? {
      score: 0,
      reasons: new Set<string>(),
      locations: [],
    };
    entry.score += points;
    entry.reasons.add(reason);
    if (locations?.length && entry.locations.length === 0) {
      entry.locations = locations;
    }
    scores.set(path, entry);
  }

  for (const dep of input.dependents ?? []) {
    const base = dep.distance === 1 ? 10 : 4;
    const weight = dep.kind === "type_only" ? base * 0.6 : base;
    add(
      dep.path,
      weight,
      dep.distance === 1 ? "direct_dependent" : "transitive_dependent",
      dep.locations,
    );
  }

  for (const dep of input.dependencies ?? []) {
    const base = dep.distance === 1 ? 7 : 3;
    const weight = dep.kind === "type_only" ? base * 0.6 : base;
    add(
      dep.path,
      weight,
      dep.distance === 1 ? "direct_dependency" : "transitive_dependency",
      dep.locations,
    );
  }

  for (const testPath of input.tests ?? []) {
    add(testPath, 9, "related_test");
  }

  for (const co of input.historicalCoChanges ?? []) {
    add(co.target, Math.min(co.commits.length * 2, 8), "historical_co_change");
  }

  return [...scores.entries()]
    .map(([path, info]) => ({
      path,
      score: Number(info.score.toFixed(2)),
      reasons: [...info.reasons],
      ...(info.locations.length ? { locations: info.locations } : {}),
    }))
    .sort((a, b) => b.score - a.score);
}
