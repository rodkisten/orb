type Entry = { path: string; mode: string; type: string; sha: string };
export function planRevert(before: Entry[], target: Entry[], current: Entry[]) {
  const map = (entries: Entry[]) =>
    new Map(
      entries
        .filter((entry) => entry.type !== "tree")
        .map((entry) => [entry.path, entry]),
    );
  const a = map(before),
    b = map(target),
    c = map(current);
  const same = (x?: Entry, y?: Entry) =>
    x?.sha === y?.sha && x?.mode === y?.mode && x?.type === y?.type;
  const changes: Array<{
    path: string;
    mode: string;
    type: "blob";
    sha: string | null;
  }> = [];
  const conflicts: string[] = [];
  for (const path of new Set([...a.keys(), ...b.keys()])) {
    const old = a.get(path),
      changed = b.get(path),
      now = c.get(path);
    if (same(old, changed)) continue;
    if (
      !same(changed, now) ||
      [old, changed].some(
        (entry) =>
          entry &&
          (entry.type !== "blob" || !["100644", "100755"].includes(entry.mode)),
      )
    ) {
      conflicts.push(path);
      continue;
    }
    if (
      old &&
      [...c.keys()].some(
        (other) =>
          other !== path &&
          (other.startsWith(path + "/") || path.startsWith(other + "/")),
      )
    ) {
      conflicts.push(path);
      continue;
    }
    changes.push({
      path,
      mode: old?.mode ?? changed!.mode,
      type: "blob",
      sha: old?.sha ?? null,
    });
  }
  return { changes, conflicts };
}
