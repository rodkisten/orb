/**
 * Validates the JSON payload produced by rodkisten/github/format in diff mode.
 * The formatter runs on untrusted repository content: its output is never
 * authoritative without checking its selected paths and size limits.
 */
export type FormatChange = { path: string; content: string };
const MAX_CHANGES = 50;
const MAX_CONTENT_BYTES = 262144;
const MAX_PAYLOAD_BYTES = 1048576;

function reject(code: string): never {
  throw new Error("ORB_QUALITY_GATE_FORMAT_" + code);
}

export function validateFormatPayload(
  source: string,
  authorizedPaths: readonly string[],
): FormatChange[] {
  if (new TextEncoder().encode(source).length > MAX_PAYLOAD_BYTES)
    reject("PAYLOAD_TOO_LARGE");
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return reject("INVALID_JSON");
  }
  if (!Array.isArray(parsed) || parsed.length > MAX_CHANGES)
    reject("INVALID_COUNT");
  const allowed = new Set(authorizedPaths);
  const seen = new Set<string>();
  const results: FormatChange[] = [];
  for (const entry of parsed) {
    if (
      !entry || typeof entry !== "object" || Array.isArray(entry) ||
      Object.keys(entry).sort().join(",") !== "content,path" ||
      typeof entry.path !== "string" ||
      typeof entry.content !== "string"
    ) reject("INVALID_ENTRY");
    const { path, content } = entry as FormatChange;
    if (
      !path || path.startsWith("/") || path.includes("\\") ||
      path.split("/").some((part) => !part || part === "." || part === ".." || part === ".git") ||
      /[\u0000-\u001f]/.test(path) || !allowed.has(path)
    ) reject("UNAUTHORIZED_PATH");
    if (seen.has(path)) reject("DUPLICATE_PATH");
    if (new TextEncoder().encode(content).length > MAX_CONTENT_BYTES ||
        content.includes("\u0000")) reject("INVALID_CONTENT");
    seen.add(path);
    results.push({ path, content });
  }
  return results;
}
