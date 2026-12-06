import { extractReferences } from "./typescript.mjs";
import { walkDependencies, discoverTests } from "./dependencies.mjs";

/** Resolve only against supplied repository files, never the host filesystem. */
export function buildCompilerIndex(ts, files) {
  const absolute = (name) => "/" + name.replace(/^\/+/, "");
  const sources = new Map(
    Object.entries(files).map(([name, value]) => [absolute(name), value]),
  );
  const directories = new Set(["/"]);
  for (const name of sources.keys()) {
    const parts = name.split("/");
    while (parts.length > 1) {
      parts.pop();
      directories.add(parts.join("/") || "/");
    }
  }
  const host = {
    fileExists: (name) => sources.has(name),
    readFile: (name) => sources.get(name),
    directoryExists: (name) => directories.has(name),
    getCurrentDirectory: () => "/",
    realpath: (name) => name,
    useCaseSensitiveFileNames: true,
    readDirectory: () => [],
  };
  const configs = new Map();
  const warnings = [];
  function optionsFor(name) {
    const parts = name.split("/");
    parts.pop();
    while (parts.length) {
      const directory = parts.join("/") || "/";
      const config = directory.replace(/\/$/, "") + "/tsconfig.json";
      if (sources.has(config)) {
        if (!configs.has(config)) {
          const parsed = ts.readConfigFile(config, host.readFile);
          const result = ts.parseJsonConfigFileContent(
            parsed.config ?? {},
            host,
            directory,
            undefined,
            config,
          );
          for (const diagnostic of [parsed.error, ...result.errors].filter(
            Boolean,
          )) {
            if (diagnostic.code !== 18003)
              warnings.push({ path: config, code: diagnostic.code });
          }
          configs.set(config, result.options);
        }
        return configs.get(config);
      }
      parts.pop();
    }
    return {
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      module: ts.ModuleKind.ESNext,
      allowJs: true,
    };
  }
  const outgoing = new Map(Object.keys(files).map((name) => [name, new Set()]));
  const incoming = new Map(Object.keys(files).map((name) => [name, new Set()]));
  const evidence = [];
  const unresolved = [];
  for (const [name, source] of Object.entries(files)) {
    if (!/\.[cm]?[jt]sx?$/.test(name)) continue;
    const extracted = extractReferences(ts, name, source);
    warnings.push(...extracted.warnings);
    const options = optionsFor(absolute(name));
    for (const reference of extracted.references) {
      const resolved = ts.resolveModuleName(
        reference.specifier,
        absolute(name),
        options,
        host,
      ).resolvedModule;
      const target = resolved?.resolvedFileName.replace(/^\//, "");
      if (!target || !incoming.has(target)) {
        unresolved.push(reference);
        continue;
      }
      outgoing.get(name).add(target);
      incoming.get(target).add(name);
      evidence.push({ ...reference, target });
    }
  }
  const graph = { outgoing, incoming, unresolved };
  return { graph, evidence, unresolved, warnings };
}

export function queryCompilerIndex(index, path, depth = 3) {
  const { graph, evidence, unresolved, warnings } = index;
  if (!graph.outgoing.has(path)) throw new Error("Target file unavailable");
  return {
    path,
    dependencies: walkDependencies(graph, path, "outgoing", depth),
    dependents: walkDependencies(graph, path, "incoming", depth),
    tests: discoverTests(graph, path, depth),
    evidence,
    unresolved,
    warnings,
    complete: false,
    scope: "provided_files",
    resolution: "typescript_virtual_filesystem",
  };
}

export function analyzeCompilerContext(ts, { files, path, depth = 3 }) {
  return queryCompilerIndex(buildCompilerIndex(ts, files), path, depth);
}
