/** Parse non-pretty TypeScript diagnostics, including pnpm workspace prefixes. */
export function normalizeTypeScript(output, { workspace = "" } = {}) {
  const findings = [];
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, "");
    const match =
      /^(?:(.*?) typecheck:\s*)?(.+?)\((\d+),(\d+)\):\s*(error|warning) TS(\d+):\s*(.*)$/.exec(
        line,
      );
    if (!match) continue;
    const [, prefix, file, row, column, severity, code, message] = match;
    const base = prefix || workspace;
    const path = file.startsWith("/") || !base ? file : base + "/" + file;
    findings.push({
      engine: "typescript",
      rule: "TS" + code,
      file: path,
      line: Number(row),
      column: Number(column),
      severity,
      message,
      status: "pending",
    });
  }
  return findings;
}

/** Preserve provenance; identical locations alone do not prove a common cause. */
export function unifyDiagnostics(...sources) {
  const groups = new Map();
  for (const finding of sources.flat()) {
    const key = JSON.stringify([
      finding.engine,
      finding.rule,
      finding.file,
      finding.line,
      finding.column,
      finding.message,
    ]);
    const existing = groups.get(key);
    if (existing) existing.occurrences++;
    else groups.set(key, { ...finding, occurrences: 1 });
  }
  return [...groups.values()];
}

/** Node's spec reporter lists failed tests with optional source locations. */
export function normalizeNodeTests(output) {
  const findings = [];
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, "").trim();
    const match = /^(?:✖|✗)\s+(.+?)(?:\s+\([\d.]+ms\))?$/.exec(line);
    if (!match || /^failing tests:?$/i.test(match[1])) continue;
    findings.push({
      engine: "node-test",
      rule: "test-failure",
      file: null,
      line: null,
      column: null,
      severity: "error",
      message: match[1],
      status: "pending",
      locationConfidence: "unknown",
    });
  }
  return unifyDiagnostics(findings);
}

/** Match exact locations first, then location-independent identities conservatively. */
export function compareUnifiedDiagnostics(before, after) {
  const identity = (d) =>
    JSON.stringify([d.engine, d.rule, d.file, d.severity, d.message]);
  const location = (d) => JSON.stringify([d.line, d.column]);
  const remaining = new Map();
  for (const d of before) {
    const key = identity(d);
    if (!remaining.has(key)) remaining.set(key, []);
    remaining.get(key).push(d);
  }
  const persistent = [],
    introduced = [],
    unmatched = [];
  for (const d of after) {
    const candidates = remaining.get(identity(d)) ?? [];
    const index = candidates.findIndex((old) => location(old) === location(d));
    if (index >= 0)
      persistent.push({
        before: candidates.splice(index, 1)[0],
        after: d,
        confidence: "exact",
      });
    else unmatched.push(d);
  }
  const ambiguous = [];
  for (const d of unmatched) {
    const candidates = remaining.get(identity(d)) ?? [];
    const competing = unmatched.filter(
      (other) => identity(other) === identity(d),
    ).length;
    if (candidates.length === 1 && competing === 1 && d.file) {
      persistent.push({
        before: candidates.pop(),
        after: d,
        confidence: "location-shift",
      });
    } else if (candidates.length) {
      ambiguous.push(d);
    } else introduced.push(d);
  }
  const ambiguousKeys = new Set(ambiguous.map(identity));
  const resolved = [...remaining.values()]
    .flat()
    .filter((d) => !ambiguousKeys.has(identity(d)));
  return {
    persistent,
    introduced,
    resolved,
    ambiguous,
    ambiguousBefore: [...remaining.values()]
      .flat()
      .filter((d) => ambiguousKeys.has(identity(d))),
  };
}

/** Worsened violations are a subset of introduced violations in schema v1. */
export function normalizeCodeStandards(report) {
  if (
    report?.schemaVersion !== 1 ||
    !Array.isArray(report.violations) ||
    !Array.isArray(report.errors)
  )
    throw new Error("Invalid Code Standards report");
  const key = (item) =>
    JSON.stringify([
      item.rule,
      item.file,
      item.kind,
      item.name,
      item.line,
      item.column,
      item.message,
    ]);
  const worsened = new Map(
    (report.worsenedViolations ?? []).map((item) => [key(item), item]),
  );
  const normalize = (item, baselineStatus) => ({
    ...item,
    engine: "rod-standards",
    status: "pending",
    baselineStatus,
    line: item.line ?? null,
    column: item.column ?? null,
  });
  return [
    ...(report.knownViolations ?? []).map((item) => normalize(item, "known")),
    ...report.violations.map((item) => {
      const regression = worsened.get(key(item));
      return normalize(
        regression ?? item,
        regression
          ? "worsened"
          : report.baseline
            ? "introduced"
            : "unclassified",
      );
    }),
    ...report.errors.map((item) => ({
      ...item,
      engine: "rod-standards",
      rule: "scanner-error",
      severity: "error",
      line: null,
      column: null,
      status: "pending",
      infrastructure: true,
    })),
  ];
}
