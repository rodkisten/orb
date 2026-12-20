export function replaceUnique(
  source: string,
  replacements: Array<{ search: string; replacement: string }>,
): string {
  let result = source;
  for (const { search, replacement } of replacements) {
    const index = result.indexOf(search);
    if (!search || index < 0 || result.indexOf(search, index + 1) >= 0)
      throw new Error("Replacement must match exactly once");
    result =
      result.slice(0, index) +
      replacement +
      result.slice(index + search.length);
    if (new TextEncoder().encode(result).length > 262144)
      throw new Error("Expanded file too large");
  }
  return result;
}

/** Apply exact, ordered unified diff hunks to LF-terminated text. No fuzzy matching. */
export function applyHunks(source: string, patch: string): string {
  if (!source.endsWith("\n") || source.includes("\r") || patch.includes("\r"))
    throw new Error("Unsupported line endings");
  const lines = source.slice(0, -1).split("\n");
  const input = patch.replace(/\n$/, "").split("\n");
  const output: string[] = [];
  let cursor = 0,
    i = 0;
  while (i < input.length) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: .*)?$/.exec(
      input[i++]!,
    );
    if (!header) throw new Error("Invalid hunk header");
    const oldCount = Number(header[2] ?? 1),
      newCount = Number(header[4] ?? 1);
    const start = Number(header[1]) - (oldCount ? 1 : 0);
    if (!Number.isSafeInteger(start) || start < cursor || start > lines.length)
      throw new Error("Invalid hunk position");
    output.push(...lines.slice(cursor, start));
    if (Number(header[3]) !== output.length + (newCount ? 1 : 0))
      throw new Error("Invalid new position");
    cursor = start;
    let removed = 0,
      added = 0;
    while (i < input.length && !input[i]!.startsWith("@@ ")) {
      const line = input[i++]!,
        marker = line[0],
        value = line.slice(1);
      if (marker === " " || marker === "-") {
        if (lines[cursor++] !== value) throw new Error("Hunk context mismatch");
        removed++;
      }
      if (marker === " " || marker === "+") {
        output.push(value);
        added++;
      }
      if (![" ", "-", "+"].includes(marker ?? ""))
        throw new Error("Unsupported patch line");
    }
    if (removed !== oldCount || added !== newCount)
      throw new Error("Hunk count mismatch");
  }
  output.push(...lines.slice(cursor));
  const result = output.length ? output.join("\n") + "\n" : "";
  if (new TextEncoder().encode(result).length > 262144)
    throw new Error("Expanded file too large");
  return result;
}
