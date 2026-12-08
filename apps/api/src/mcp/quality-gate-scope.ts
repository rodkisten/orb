import { rejectFormat, type FormatChange } from "./quality-gate-format";

type GitApi = <T>(path: string, method?: string, body?: unknown) => Promise<T>;
type Entry = {
  path: string;
  type: string;
  mode: string;
  sha: string;
  size?: number;
};
type Budget = { cells: number };
const MAX_CELLS = 8_000_000;
const MAX_BYTES = 262144;
const lines = (source: string) => source.match(/[^\n]*\n|[^\n]+$/g) ?? [];

// Enumerate the edges of ALL optimal line alignments, not one arbitrary
// LCS. Repeated lines must never widen the set of allowed formatter edits.
function walkOptimalDiff(
  before: string[],
  after: string[],
  budget: Budget,
  visit: (kind: "match" | "delete" | "insert", i: number, j: number) => void,
) {
  const width = after.length + 1,
    cells = (before.length + 1) * width;
  if (cells > budget.cells) rejectFormat("SCOPE_LIMIT");
  budget.cells -= cells;
  const ids = new Map<string, number>();
  function intern(line: string) {
    let id = ids.get(line);
    if (id === undefined) {
      id = ids.size + 1;
      ids.set(line, id);
    }
    return id;
  }
  const a = before.map(intern),
    b = after.map(intern);
  const score = new Uint32Array(cells);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const k = i * width + j;
      score[k] =
        a[i] === b[j]
          ? score[k + width + 1]! + 1
          : Math.max(score[k + width]!, score[k + 1]!);
    }
  }
  const reachable = new Uint8Array(cells);
  reachable[0] = 1;
  for (let i = 0; i <= a.length; i++) {
    for (let j = 0; j <= b.length; j++) {
      const k = i * width + j;
      if (!reachable[k]) continue;
      const best = score[k]!;
      if (
        i < a.length &&
        j < b.length &&
        a[i] === b[j] &&
        score[k + width + 1]! + 1 === best
      ) {
        visit("match", i, j);
        reachable[k + width + 1] = 1;
      }
      if (i < a.length && score[k + width] === best) {
        visit("delete", i, j);
        reachable[k + width] = 1;
      }
      if (j < b.length && score[k + 1] === best) {
        visit("insert", i, j);
        reachable[k + 1] = 1;
      }
    }
  }
}

/** Allow changes only to lines definitely introduced by the candidate.
 * Insertions may touch either edge of an allowed line; deletion-only diffs
 * grant no new line permissions. Preserve exact line endings, including EOF.
 */
export function verifyScopedFormatting(
  parent: string | null,
  candidate: string,
  formatted: string,
  budget: Budget = { cells: MAX_CELLS },
): void {
  if (candidate === formatted) rejectFormat("NOOP");
  if (parent === null) return; // Entire genuinely new regular file is in scope.
  if (parent === candidate) rejectFormat("OUTSIDE_DIFF");
  const original = lines(candidate),
    output = lines(formatted);
  // A line found anywhere in the parent might be unchanged in Git's
  // alignment (including moved blocks or repeated lines). Protect all such
  // occurrences, even when a particular diff algorithm marks one as added.
  const parentLines = new Set(lines(parent));
  const protectedLines = original.map((line) =>
    parentLines.has(line) ? 1 : 0,
  );
  const allowed = (i: number) =>
    i >= 0 && i < original.length && protectedLines[i] === 0;
  walkOptimalDiff(original, output, budget, (kind, i) => {
    if (
      (kind === "delete" && !allowed(i)) ||
      (kind === "insert" && !allowed(i - 1) && !allowed(i))
    )
      rejectFormat("OUTSIDE_DIFF");
  });
}

/** Independently prove runner output against immutable Git objects.
 * Reads are cached per tree and blob; invalid, absent, or truncated objects
 * fail closed. Explicit renames are excluded by the caller.
 */
export async function verifyFormatChanges(
  api: GitApi,
  parentSha: string,
  candidateSha: string,
  changes: readonly FormatChange[],
): Promise<void> {
  if (!changes.length) return;
  const [parent, candidate] = await Promise.all([
    api<{ tree: { sha: string } }>("/git/commits/" + parentSha),
    api<{ tree: { sha: string }; parents: Array<{ sha: string }> }>(
      "/git/commits/" + candidateSha,
    ),
  ]);
  if (
    candidate.parents?.length !== 1 ||
    candidate.parents[0]?.sha !== parentSha
  )
    rejectFormat("PARENT_MISMATCH");
  const treeCache = new Map<string, Entry[]>();
  const blobCache = new Map<string, string>();
  async function readPath(root: string, path: string): Promise<string | null> {
    let sha = root;
    const parts = path.split("/");
    for (let i = 0; i < parts.length; i++) {
      let entries = treeCache.get(sha);
      if (!entries) {
        const result = await api<{ tree: Entry[]; truncated?: boolean }>(
          "/git/trees/" + sha,
        );
        if (result.truncated || !Array.isArray(result.tree))
          rejectFormat("TREE_INCOMPLETE");
        entries = result.tree;
        treeCache.set(sha, entries);
      }
      const entry = entries.find((item) => item.path === parts[i]);
      if (!entry) return null;
      if (i < parts.length - 1) {
        if (entry.type !== "tree" || entry.mode !== "040000")
          rejectFormat("INVALID_TARGET");
        sha = entry.sha;
        continue;
      }
      if (
        entry.type !== "blob" ||
        !["100644", "100755"].includes(entry.mode) ||
        (entry.size ?? 0) > MAX_BYTES
      )
        rejectFormat("INVALID_TARGET");
      const cached = blobCache.get(entry.sha);
      if (cached !== undefined) return cached;
      const blob = await api<{
        encoding: string;
        size: number;
        content: string;
      }>("/git/blobs/" + entry.sha);
      if (
        blob.encoding !== "base64" ||
        blob.size > MAX_BYTES ||
        blob.content.length > MAX_BYTES * 2
      )
        rejectFormat("INVALID_BLOB");
      let content: string;
      try {
        const bytes = Uint8Array.from(
          atob(blob.content.replace(/\s/g, "")),
          (c) => c.charCodeAt(0),
        );
        if (bytes.length !== blob.size || bytes.length > MAX_BYTES)
          rejectFormat("INVALID_BLOB");
        content = new TextDecoder("utf-8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(bytes);
      } catch {
        return rejectFormat("INVALID_BLOB");
      }
      if (content.includes("\0")) rejectFormat("INVALID_BLOB");
      blobCache.set(entry.sha, content);
      return content;
    }
    return rejectFormat("INVALID_TARGET");
  }

  const budget = { cells: MAX_CELLS };
  for (const change of changes) {
    const before = await readPath(parent.tree.sha, change.path);
    const current = await readPath(candidate.tree.sha, change.path);
    if (current === null) rejectFormat("INVALID_TARGET");
    verifyScopedFormatting(before, current, change.content, budget);
  }
}
