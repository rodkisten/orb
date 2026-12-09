/** Parse non-pretty TypeScript diagnostics, including pnpm workspace prefixes. */
export function normalizeTypeScript(output, { workspace = '' } = {}) {
  const findings = [];
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '');
    const match = /^(?:(.*?) typecheck:\s*)?(.+?)\((\d+),(\d+)\):\s*(error|warning) TS(\d+):\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, prefix, file, row, column, severity, code, message] = match;
    const base = prefix || workspace;
    const path = file.startsWith('/') || !base ? file : base + '/' + file;
    findings.push({ engine: 'typescript', rule: 'TS' + code, file: path,
      line: Number(row), column: Number(column), severity, message, status: 'pending' });
  }
  return findings;
}

/** Preserve provenance; identical locations alone do not prove a common cause. */
export function unifyDiagnostics(...sources) {
  const groups = new Map();
  for (const finding of sources.flat()) {
    const key = JSON.stringify([finding.engine, finding.rule, finding.file,
      finding.line, finding.column, finding.message]);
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
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '').trim();
    const match = /^(?:✖|✗)\s+(.+?)(?:\s+\([\d.]+ms\))?$/.exec(line);
    if (!match || /^failing tests:?$/i.test(match[1])) continue;
    findings.push({ engine: 'node-test', rule: 'test-failure', file: null,
      line: null, column: null, severity: 'error', message: match[1],
      status: 'pending', locationConfidence: 'unknown' });
  }
  return unifyDiagnostics(findings);
}
