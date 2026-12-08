/** Literal search avoids unbounded regular expression execution in Workers. */
export function searchLines(
  source: string,
  query: string,
  caseSensitive: boolean,
  limit: number,
) {
  const lines = source.split(/\r?\n/);
  const needle = caseSensitive ? query : query.toLowerCase();
  const matches: Array<{
    line: number;
    column: number;
    text: string;
    context: string;
  }> = [];
  for (let i = 0; i < lines.length && matches.length < limit; i++) {
    const value = caseSensitive ? lines[i]! : lines[i]!.toLowerCase();
    const index = value.indexOf(needle);
    if (index < 0) continue;
    matches.push({
      line: i + 1,
      column: index + 1,
      text: lines[i]!.slice(0, 500),
      context: lines
        .slice(Math.max(0, i - 1), i + 2)
        .join("\n")
        .slice(0, 1500),
    });
  }
  return matches;
}
