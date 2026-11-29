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

export function correlateFailures(
  logs: Array<{
    jobId: number;
    evidence: Array<{
      code?: string;
      file?: string;
      line?: number;
      message: string;
    }>;
  }>,
) {
  const groups = new Map<
    string,
    {
      code?: string;
      file?: string;
      line?: number;
      message: string;
      jobIds: number[];
    }
  >();
  for (const log of logs) {
    for (const { code, file, line, message } of log.evidence) {
      const key = JSON.stringify([code, file, line, message]);
      const group = groups.get(key) ?? {
        code,
        file,
        line,
        message,
        jobIds: [],
      };
      if (!group.jobIds.includes(log.jobId)) group.jobIds.push(log.jobId);
      groups.set(key, group);
    }
  }
  return [...groups.values()]
    .sort(
      (a, b) =>
        b.jobIds.length - a.jobIds.length || Number(!a.code) - Number(!b.code),
    )
    .slice(0, 12);
}
