import {
  resolveAutofixTools,
  resolveCodeStandardsBinary,
} from "./autofix-tools.mjs";
import { readFileSync, realpathSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";

const strategies = {
  "max-lines": "split-module",
  "max-lines-per-function": "extract-function",
  complexity: "decompose-decisions",
  "max-depth": "reduce-nesting",
  "max-params": "review-parameters",
  "max-statements": "extract-function",
};

export function normalizeOxlint(output, root) {
  const parsed = JSON.parse(output);

  if (!Array.isArray(parsed.diagnostics))
    throw new Error("Invalid Oxlint diagnostics");

  return parsed.diagnostics.map((d) => {
    const rule = String(d.code ?? d.ruleId ?? "unknown");
    const name = rule.match(/\(([^()]+)\)$/)?.[1] ?? rule.split(/[:/]/).at(-1);
    const span = d.labels?.[0]?.span;

    return {
      engine: "oxlint",
      rule,
      file: d.filename ?? null,
      line: span?.line ?? null,
      column: span?.column ?? null,
      offset: span?.offset ?? null,
      length: span?.length ?? null,
      help: d.help ?? null,
      excerpt: root ? sourceExcerpt(root, d.filename, span?.line) : null,
      severity: d.severity ?? "unknown",
      message: d.message ?? "",
      repairStrategy: strategies[name] ?? null,
      status: "pending",
    };
  });
}

export function scanOxlint(root, execute) {
  const binary =
    resolveAutofixTools(root, "package.json").available.oxlint?.binary ??
    resolveCodeStandardsBinary(root, "oxlint");

  if (!binary) throw new Error("Oxlint unavailable");

  const result = execute(binary, ["--format", "json", "."]);

  if (result.error || ![0, 1].includes(result.exitCode))
    throw new Error("Oxlint scan failed");

  return normalizeOxlint(result.stdout, root);
}

export function compareDiagnostics(before, after) {
  const groups = new Map();

  for (const [key, items] of [
    ["before", before],
    ["after", after],
  ]) {
    for (const item of items) {
      const group = groups.get(item.rule) ?? {
        rule: item.rule,
        before: 0,
        after: 0,
      };

      group[key]++;
      groups.set(item.rule, group);
    }
  }

  return {
    before: before.length,
    after: after.length,
    netReduction: before.length - after.length,
    rules: [...groups.values()].sort((a, b) => b.after - a.after),
  };
}

function sourceExcerpt(root, filename, line) {
  if (typeof filename !== "string" || !Number.isInteger(line) || line < 1)
    return null;

  try {
    const base = realpathSync(root);
    const file = realpathSync(resolve(base, filename));
    const rel = relative(base, file);

    if (!rel || rel === ".." || rel.startsWith("../") || isAbsolute(rel))
      return null;

    const lines = readFileSync(file, "utf8").split(/\r?\n/);
    const start = Math.max(1, line - 3);

    return lines.slice(start - 1, line + 3).map((text, i) => ({
      line: start + i,
      text: text.slice(0, 240),
    }));
  } catch {
    return null;
  }
}
