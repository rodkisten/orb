/**
 * Validates the JSON payload produced by rodkisten/github/format in diff mode.
 * The formatter runs on untrusted repository content: its output is never
 * authoritative without checking its selected paths and size limits.
 */
export type FormatChange = { path: string; content: string };
const MAX_CHANGES = 50;
const MAX_CONTENT_BYTES = 262144;
const MAX_PAYLOAD_BYTES = 1048576;

export function rejectFormat(code: string): never {
  throw new Error("ORB_QUALITY_GATE_FORMAT_" + code);
}

const generatedLocks = new Set([
  "pnpm-lock.yaml",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "Cargo.lock",
  "bun.lock",
  "bun.lockb",
]);
const supported =
  /\.(?:[cm]?[jt]sx?|jsonc?|ya?ml|css|scss|less|html|vue|mdx?|graphql|gql|svelte|astro)$/i;

export function isFormatPath(path: string): boolean {
  return (
    path !== ".orb.yml" &&
    !generatedLocks.has(path.split("/").at(-1) ?? "") &&
    supported.test(path)
  );
}

export function validateFormatPayload(
  source: string,
  authorizedPaths: readonly string[],
): FormatChange[] {
  if (new TextEncoder().encode(source).length > MAX_PAYLOAD_BYTES)
    rejectFormat("PAYLOAD_TOO_LARGE");
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return rejectFormat("INVALID_JSON");
  }
  if (!Array.isArray(parsed) || parsed.length > MAX_CHANGES)
    rejectFormat("INVALID_COUNT");
  const allowed = new Set(authorizedPaths);
  const seen = new Set<string>();
  const results: FormatChange[] = [];
  for (const entry of parsed) {
    if (
      !entry ||
      typeof entry !== "object" ||
      Array.isArray(entry) ||
      Object.keys(entry).sort().join(",") !== "content,path" ||
      typeof entry.path !== "string" ||
      typeof entry.content !== "string"
    )
      rejectFormat("INVALID_ENTRY");
    const { path, content } = entry as FormatChange;
    if (
      !path ||
      path.startsWith("/") ||
      path.includes("\\") ||
      path
        .split("/")
        .some(
          (part) =>
            !part ||
            part === "." ||
            part === ".." ||
            part.toLowerCase() === ".git",
        ) ||
      /[\u0000-\u001f]/.test(path) ||
      !allowed.has(path) ||
      !isFormatPath(path)
    )
      rejectFormat("UNAUTHORIZED_PATH");
    if (seen.has(path)) rejectFormat("DUPLICATE_PATH");
    if (
      new TextEncoder().encode(content).length > MAX_CONTENT_BYTES ||
      content.includes("\u0000")
    )
      rejectFormat("INVALID_CONTENT");
    seen.add(path);
    results.push({ path, content });
  }
  return results;
}
