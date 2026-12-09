import { resolveAutofixTools, resolveCodeStandardsBinary } from './autofix-tools.mjs';

const strategies = {
  'max-lines-per-function': 'extract-function',
  complexity: 'decompose-decisions',
  'max-depth': 'reduce-nesting',
  'max-params': 'review-parameters',
  'max-statements': 'extract-function',
};

export function normalizeOxlint(output) {
  const parsed = JSON.parse(output);
  if (!Array.isArray(parsed.diagnostics)) throw new Error('Invalid Oxlint diagnostics');
  return parsed.diagnostics.map(d => {
    const rule = String(d.code ?? d.ruleId ?? 'unknown');
    const name = rule.split(/[:/]/).at(-1).replace(/\)$/, '');
    const span = d.labels?.[0]?.span;
    return {
      engine: 'oxlint', rule, file: d.filename ?? null,
      line: span?.line ?? null, column: span?.column ?? null,
      severity: d.severity ?? 'unknown', message: d.message ?? '',
      repairStrategy: strategies[name] ?? null, status: 'pending',
    };
  });
}

export function scanOxlint(root, execute) {
  const binary = resolveAutofixTools(root, 'package.json').available.oxlint?.binary ??
    resolveCodeStandardsBinary(root, 'oxlint');
  if (!binary) throw new Error('Oxlint unavailable');
  const result = execute(binary, ['--format', 'json', '.']);
  if (result.error || ![0, 1].includes(result.exitCode))
    throw new Error('Oxlint scan failed');
  return normalizeOxlint(result.stdout);
}

export function compareDiagnostics(before, after) {
  const groups = new Map();
  for (const [key, items] of [['before', before], ['after', after]]) {
    for (const item of items) {
      const group = groups.get(item.rule) ?? { rule: item.rule, before: 0, after: 0 };
      group[key]++;
      groups.set(item.rule, group);
    }
  }
  return { before: before.length, after: after.length,
    netReduction: before.length - after.length,
    rules: [...groups.values()].sort((a, b) => b.after - a.after) };
}
