export function sourcePath(value: string): string | undefined {
  const path = value
    .trim()
    .replace(/^\.\//, "")
    .replace(/^\/home\/runner\/work\/[^/]+\/[^/]+\//, "");
  if (
    !path ||
    path.length > 300 ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((part) => !part || part === "." || part === "..") ||
    !/^[\w@./ -]+$/.test(path) ||
    /(?:^|\/)(?:\.env[^/]*|[^/]+\.(?:pem|key|p12))$/i.test(path)
  )
    return undefined;
  return path;
}

export function sourceExcerpt(source: string, line: number) {
  const lines = source.split(/\r?\n/);
  if (!Number.isSafeInteger(line) || line < 1 || line > lines.length)
    return undefined;
  const start = Math.max(1, line - 5);
  const end = Math.min(lines.length, line + 5);
  return {
    start,
    end,
    text: lines
      .slice(start - 1, end)
      .join("\n")
      .slice(0, 4000),
  };
}
