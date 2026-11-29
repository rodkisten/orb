/** Extract bounded, observed failure evidence from already-redacted logs. */
export function failureEvidence(logs: string) {
  const lines = logs.split(/\r?\n/).map((line) =>
    line.replace(/^\d{4}-\d{2}-\d{2}T\S+Z\s+/, "").replace(/\x1b\[[0-9;]*m/g, ""),
  );
  const matches = lines.flatMap((line, index) => {
    const ts = /^(.*?)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.*)/.exec(line);
    const code = /\b(ERR_[A-Z_]+|TS\d+)\b/.exec(line)?.[1];
    if (!ts && !code && !/##\[error\]|\b(?:Error:|FAIL\b|not ok \d+)/.test(line)) return [];
    return [{
      kind: ts ? "typescript" : code?.startsWith("ERR_MODULE") ? "module_resolution" : "reported_error",
      code,
      file: ts?.[1],
      line: ts ? Number(ts[2]) : undefined,
      column: ts ? Number(ts[3]) : undefined,
      message: line.slice(0, 1200),
      excerpt: lines.slice(Math.max(0, index - 2), index + 4).join("\n").slice(0, 2400),
    }];
  });
  return matches.filter((item, i) => matches.findIndex((other) => other.message === item.message) === i).slice(0, 8);
}
