// Reconcile immutable file versions without overwriting concurrent edits.
// null represents an absent file, including deletions.
export function reconcileFile(base, local, remote) {
  if (local === remote || local === base) {
    return { status: 'unchanged', content: remote };
  }

  if (remote === base) {
    return { status: 'apply', content: local };
  }

  return { status: 'conflict' };
}

export function reconcileFiles(entries) {
  const changes = [];
  const conflicts = [];
  const seen = new Set();

  for (const { path, base, local, remote } of entries) {
    if (seen.has(path)) throw new Error('RECONCILE_DUPLICATE_PATH');
    seen.add(path);

    const result = reconcileFile(base, local, remote);

    if (result.status === 'conflict') conflicts.push(path);
    if (result.status === 'apply') {
      changes.push(
        result.content === null
          ? { path, delete: true }
          : { path, content: result.content },
      );
    }
  }

  return conflicts.length
    ? { status: 'conflict', conflicts, changes: [] }
    : { status: 'ready', conflicts: [], changes };
}
