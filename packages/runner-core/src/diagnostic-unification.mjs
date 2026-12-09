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
