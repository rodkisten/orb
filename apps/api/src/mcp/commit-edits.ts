export function replaceUnique(source: string, replacements: Array<{ search: string; replacement: string }>): string {
  let result = source;
  for (const { search, replacement } of replacements) {
    const index = result.indexOf(search);
    if (!search || index < 0 || result.indexOf(search, index + 1) >= 0) throw new Error("Replacement must match exactly once");
    result = result.slice(0, index) + replacement + result.slice(index + search.length);
    if (new TextEncoder().encode(result).length > 262144) throw new Error("Expanded file too large");
  }
  return result;
}
