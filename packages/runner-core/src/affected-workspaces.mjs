// Pure planner: callers supply the complete package-manager workspace inventory.
export function planAffectedWorkspaces(workspaces, changedPaths) {
  const names = new Map();
  const roots = new Set();
  for (const workspace of workspaces) {
    if (
      !workspace.name ||
      !workspace.path ||
      workspace.path === '.' ||
      workspace.path.startsWith('/') ||
      workspace.path.split('/').some((p) => !p || p === '.' || p === '..') ||
      names.has(workspace.name) ||
      roots.has(workspace.path)
    ) {
      return { scope: 'global', reason: 'ambiguous-workspace-inventory' };
    }
    names.set(workspace.name, workspace);
    roots.add(workspace.path);
  }
  const ordered = [...workspaces].sort((a, b) => b.path.length - a.path.length);
  const affected = new Set();
  for (const path of changedPaths) {
    const owner = ordered.find((w) => path.startsWith(w.path + '/'));
    if (
      !owner ||
      /(?:^|\/)(?:package\.json|pnpm-lock\.yaml|package-lock\.json|pnpm-workspace\.yaml|tsconfig[^/]*\.json)$/.test(
        path,
      )
    ) {
      return { scope: 'global', reason: 'shared-or-unmapped-change' };
    }
    affected.add(owner.name);
  }
  const reverse = new Map();
  for (const workspace of workspaces) {
    for (const dependency of workspace.dependencies ?? []) {
      if (!names.has(dependency)) continue;
      if (!reverse.has(dependency)) reverse.set(dependency, new Set());
      reverse.get(dependency).add(workspace.name);
    }
  }
  const queue = [...affected];
  for (let i = 0; i < queue.length; i++) {
    for (const dependent of reverse.get(queue[i]) ?? []) {
      if (!affected.has(dependent)) {
        affected.add(dependent);
        queue.push(dependent);
      }
    }
  }
  return { scope: 'affected', names: [...affected].sort() };
}
