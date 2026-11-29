/** Extract bounded, observed failure evidence from already-redacted logs. */
export function failureEvidence(logs: string) {
  const lines = logs
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\d{4}-\d{2}-\d{2}T\S+Z\s+/, "")
        .replace(/\x1b\[[0-9;]*m/g, ""),
    );
  const matches = lines.flatMap((line, index) => {
    const ts = /^(.*?)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.*)/.exec(line);
    const code = /\b(ERR_[A-Z_]+|TS\d+)\b/.exec(line)?.[1];
    if (
      !ts &&
      !code &&
      !/##\[error\]|\b(?:Error:|FAIL\b|not ok \d+)/.test(line)
    )
      return [];
    return [
      {
        kind: ts
          ? "typescript"
          : code?.startsWith("ERR_MODULE")
            ? "module_resolution"
            : "reported_error",
        code,
        file: ts?.[1],
        line: ts ? Number(ts[2]) : undefined,
        column: ts ? Number(ts[3]) : undefined,
        message: line.slice(0, 1200),
        excerpt: lines
          .slice(Math.max(0, index - 2), index + 4)
          .join("\n")
          .slice(0, 2400),
      },
    ];
  });
  const unique = new Map(matches.map((item) => [item.message, item]));
  const priority = (item: (typeof matches)[number]) =>
    item.kind === "typescript" || item.kind === "module_resolution"
      ? 0
      : item.code
        ? 1
        : /Process completed with exit code/.test(item.message)
          ? 3
          : 2;
  return [...unique.values()]
    .sort((a, b) => priority(a) - priority(b))
    .slice(0, 8);
}
