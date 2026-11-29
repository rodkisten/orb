/** Build a graph from parser-provided import/export references. No source execution. */
export function buildDependencyGraph(files, references, aliases = {}) {
  const paths = new Set(files);
  const outgoing = new Map(files.map((path) => [path, new Set()]));
  const incoming = new Map(files.map((path) => [path, new Set()]));
  const unresolved = [];
  const extensions = [
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".mts",
    ".cts",
    ".mjs",
    ".cjs",
    ".json",
  ];
  function normalize(path) {
    const parts = [];
    for (const part of path.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (!parts.length) return null;
        parts.pop();
      } else parts.push(part);
    }
    return parts.join("/");
  }
  function resolve(from, specifier) {
    const candidates = [];
    if (specifier.startsWith(".")) {
      candidates.push(from.split("/").slice(0, -1).concat(specifier).join("/"));
    } else {
      for (const [prefix, roots] of Object.entries(aliases).sort(
        (a, b) => b[0].length - a[0].length,
      )) {
        if (specifier.startsWith(prefix)) {
          for (const root of Array.isArray(roots) ? roots : [roots]) {
            candidates.push(root + "/" + specifier.slice(prefix.length));
          }
          break;
        }
      }
    }
    for (const candidate of candidates) {
      const base = normalize(candidate);
      if (base === null) continue;
      const stem = base.replace(/\.(?:mjs|cjs|js|jsx)$/, "");
      for (const path of [
        base,
        ...extensions.map((ext) => stem + ext),
        ...extensions.map((ext) => base + "/index" + ext),
      ]) {
        if (paths.has(path)) return path;
      }
    }
    return null;
  }
  for (const reference of references) {
    if (!paths.has(reference.from)) continue;
    const target = resolve(reference.from, reference.specifier);
    if (!target) {
      unresolved.push(reference);
      continue;
    }
    outgoing.get(reference.from).add(target);
    incoming.get(target).add(reference.from);
  }
  return { outgoing, incoming, unresolved };
}

export function walkDependencies(
  graph,
  path,
  direction = "incoming",
  depth = 3,
) {
  if (!Number.isInteger(depth) || depth < 1 || depth > 5)
    throw new RangeError("Depth must be 1–5");
  if (direction !== "incoming" && direction !== "outgoing")
    throw new Error("Invalid direction");
  const edges = graph[direction];
  if (!edges.has(path)) return [];
  const visited = new Set([path]);
  const queue = [{ path, distance: 0, via: [path] }];
  const result = [];
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    if (current.distance >= depth) continue;
    for (const target of [...edges.get(current.path)].sort()) {
      if (visited.has(target)) continue;
      visited.add(target);
      const entry = {
        path: target,
        distance: current.distance + 1,
        via: [...current.via, target],
      };
      queue.push(entry);
      result.push(entry);
    }
  }
  return result;
}

export function discoverTests(graph, path, depth = 3) {
  const isTest = (name) =>
    /(?:^|\/)(?:__tests__|tests?|specs?)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(
      name,
    );
  const related = walkDependencies(graph, path, "incoming", depth)
    .filter((entry) => isTest(entry.path))
    .map((entry) => ({
      ...entry,
      confirmed: true,
      evidence: "dependency_path",
    }));
  const known = new Set(related.map((entry) => entry.path));
  const stem = path
    .split("/")
    .pop()
    .replace(/\.[^.]+$/, "");
  for (const candidate of graph.incoming.keys()) {
    if (candidate === path || known.has(candidate) || !isTest(candidate))
      continue;
    const name = candidate
      .split("/")
      .pop()
      .replace(/\.[^.]+$/, "")
      .replace(/\.(test|spec)$/, "");
    if (name === stem)
      related.push({
        path: candidate,
        distance: null,
        via: [],
        confirmed: false,
        evidence: "filename_convention",
      });
  }
  return related;
}
