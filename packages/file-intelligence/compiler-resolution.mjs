import { extractReferences } from "./typescript.mjs";
import { walkDependencies, discoverTests } from "./dependencies.mjs";

/** Resolve only against supplied repository files, never the host filesystem. */
export function buildCompilerIndex(ts, files) {
  // Normaliza segmentos de caminho (`./`, `../`, `\`) mantendo a barra inicial `/`
  // para que o VFS do TypeScript opere em paths canônicos.
  function normalizeAbs(name) {
    const parts = [];
    for (const part of String(name).replace(/\\/g, "/").split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (parts.length) parts.pop();
      } else {
        parts.push(part);
      }
    }
    return "/" + parts.join("/");
  }

  // Mapeia path absoluto normalizado -> chave original fornecida em `files`
  // e vice-versa, preservando exatamente as chaves do chamador no grafo final.
  const sources = new Map();
  const absToOriginal = new Map();
  const originalToAbs = new Map();

  for (const [name, value] of Object.entries(files)) {
    const abs = normalizeAbs(name);
    sources.set(abs, value);
    if (!absToOriginal.has(abs)) {
      absToOriginal.set(abs, name);
    }
    originalToAbs.set(name, abs);
  }

  // Constrói o conjunto de diretórios virtuais existentes a partir dos arquivos fornecidos.
  const directories = new Set(["/"]);
  for (const absPath of sources.keys()) {
    const parts = absPath.split("/");
    while (parts.length > 2) {
      parts.pop();
      directories.add(parts.join("/"));
    }
  }

  // Implementa `readDirectory` sobre `sources` usando `ts.matchFiles` para que
  // `parseJsonConfigFileContent` consiga expandir `include`/`exclude` de `tsconfig.json`
  // sem tocar o sistema de arquivos real.
  function readVirtualDirectory(
    rootDir,
    extensions,
    excludes,
    includes,
    depth,
  ) {
    const normalizedRoot = normalizeAbs(rootDir);
    const getFileSystemEntries = (dir) => {
      const normDir = normalizeAbs(dir);
      const prefix = normDir === "/" ? "/" : normDir + "/";
      const matchedFiles = [];
      const matchedDirs = new Set();

      for (const filePath of sources.keys()) {
        if (!filePath.startsWith(prefix)) continue;
        const rest = filePath.slice(prefix.length);
        if (!rest) continue;
        const slashIdx = rest.indexOf("/");
        if (slashIdx === -1) {
          matchedFiles.push(filePath);
        } else {
          matchedDirs.add(prefix + rest.slice(0, slashIdx));
        }
      }
      return { files: matchedFiles, directories: [...matchedDirs] };
    };

    if (typeof ts.matchFiles === "function") {
      return ts.matchFiles(
        normalizedRoot,
        extensions,
        excludes,
        includes,
        true,
        "/",
        depth,
        getFileSystemEntries,
        (p) => p,
      );
    }
    return [...sources.keys()];
  }

  const host = {
    fileExists: (name) => sources.has(normalizeAbs(name)),
    readFile: (name) => sources.get(normalizeAbs(name)),
    directoryExists: (name) => directories.has(normalizeAbs(name)),
    getCurrentDirectory: () => "/",
    getDirectories: (dir) => {
      const normDir = normalizeAbs(dir);
      const prefix = normDir === "/" ? "/" : normDir + "/";
      const subs = new Set();
      for (const d of directories) {
        if (d !== normDir && d.startsWith(prefix)) {
          const rest = d.slice(prefix.length);
          if (rest && !rest.includes("/")) subs.add(rest);
        }
      }
      return [...subs];
    },
    realpath: (name) => normalizeAbs(name),
    useCaseSensitiveFileNames: true,
    readDirectory: readVirtualDirectory,
  };

  // Cache oficial do TypeScript para resolução de módulos no host virtual.
  const resolutionCache =
    typeof ts.createModuleResolutionCache === "function"
      ? ts.createModuleResolutionCache("/", (f) => f)
      : undefined;

  const configs = new Map();
  const configPrefixes = new Map(); // configPath -> prefixos de paths/baseUrl para diagnósticos
  const warnings = [];

  function optionsFor(absFilePath) {
    const parts = absFilePath.split("/");
    parts.pop();

    while (parts.length >= 1) {
      const directory = parts.join("/") || "/";
      const baseDir = directory === "/" ? "" : directory;

      // Suporta tanto `tsconfig.json` quanto `jsconfig.json` no diretório mais próximo.
      for (const configName of ["tsconfig.json", "jsconfig.json"]) {
        const config = `${baseDir}/${configName}`;
        if (!sources.has(config)) continue;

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
            // 18003: "No inputs were found in config file" — esperado em snapshots parciais
            if (diagnostic.code !== 18003) {
              warnings.push({
                path: absToOriginal.get(config) ?? config,
                code: diagnostic.code,
              });
            }
          }

          // Em `jsconfig.json`, `allowJs` é implícito; garantimos fallback caso não definido.
          const options =
            configName === "jsconfig.json"
              ? { allowJs: true, ...result.options }
              : result.options;

          configs.set(config, options);

          // Registra prefixos de `paths` para ajudar a distinguir imports internos não resolvidos
          // de pacotes externos de `node_modules` na avaliação de completude.
          const pathKeys = Object.keys(options.paths ?? {}).map((k) =>
            k.endsWith("/*") ? k.slice(0, -2) : k.replace(/\/+$/, ""),
          );
          configPrefixes.set(config, {
            hasBaseUrl: Boolean(options.baseUrl),
            pathPrefixes: pathKeys,
          });
        }
        return configs.get(config);
      }

      if (parts.length === 1) break;
      parts.pop();
    }

    // Fallback moderno quando o subconjunto de arquivos não inclui tsconfig.json
    return {
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      module: ts.ModuleKind.ESNext,
      allowJs: true,
    };
  }

  // Resolve diretivas `/// <reference path="..." />` diretamente no VFS,
  // pois `ts.resolveModuleName` espera módulos com exports e falha em arquivos de ambiente/globais.
  function resolveReferenceDirective(fromAbs, specifier) {
    const fromDir = fromAbs.slice(0, fromAbs.lastIndexOf("/")) || "/";
    const candidate = normalizeAbs(`${fromDir}/${specifier}`);
    if (absToOriginal.has(candidate)) return absToOriginal.get(candidate);
    for (const ext of [".d.ts", ".d.mts", ".d.cts", ".ts", ".tsx"]) {
      if (absToOriginal.has(candidate + ext))
        return absToOriginal.get(candidate + ext);
    }
    return null;
  }

  const outgoing = new Map(Object.keys(files).map((name) => [name, new Set()]));
  const incoming = new Map(Object.keys(files).map((name) => [name, new Set()]));
  const evidence = [];
  const unresolved = [];
  const seenUnresolved = new Set();

  for (const [name, source] of Object.entries(files)) {
    if (!/\.[cm]?[jt]sx?$/.test(name)) continue;

    const extracted = extractReferences(ts, name, source);
    warnings.push(...extracted.warnings);

    const absName = originalToAbs.get(name);
    const options = optionsFor(absName);

    for (const reference of extracted.references) {
      let target = null;

      if (reference.kind === "reference_directive") {
        target = resolveReferenceDirective(absName, reference.specifier);
      } else {
        const resolved = ts.resolveModuleName(
          reference.specifier,
          absName,
          options,
          host,
          resolutionCache,
        ).resolvedModule;

        if (resolved?.resolvedFileName) {
          const resolvedAbs = normalizeAbs(resolved.resolvedFileName);
          target = absToOriginal.get(resolvedAbs) ?? null;
        }
      }

      if (!target || !incoming.has(target)) {
        // Evita duplicar exatamente a mesma referência não resolvida no mesmo arquivo
        const key = `${name}\0${reference.kind}\0${reference.specifier}`;
        if (!seenUnresolved.has(key)) {
          seenUnresolved.add(key);
          unresolved.push(reference);
        }
        continue;
      }

      // Ignora auto-importação para evitar ciclos triviais de distância 1 consigo mesmo
      if (target === name) continue;

      outgoing.get(name).add(target);
      incoming.get(target).add(name);
      evidence.push({ ...reference, target });
    }
  }

  const graph = { outgoing, incoming, unresolved };
  return { graph, evidence, unresolved, warnings };
}

export function queryCompilerIndex(index, path, depth = 3) {
  if (!index || !index.graph || !index.graph.outgoing) {
    throw new TypeError("Invalid compiler index");
  }

  const { graph, evidence, unresolved, warnings } = index;
  if (!graph.outgoing.has(path)) throw new Error("Target file unavailable");

  const dependencies = walkDependencies(graph, path, "outgoing", depth);
  const dependents = walkDependencies(graph, path, "incoming", depth);
  const tests = discoverTests(graph, path, depth);

  // Verifica se algum import relativo não foi resolvido (imports de terceiros como
  // 'react' ou 'node:fs' são externos a `provided_files` e não invalidam a completude local).
  const hasRelativeUnresolved = unresolved.some((ref) => {
    const spec = ref.specifier;
    return (
      spec === "." ||
      spec === ".." ||
      spec.startsWith("./") ||
      spec.startsWith("../") ||
      ref.kind === "reference_directive"
    );
  });

  // Verifica se algum caminho no grafo foi truncado pelo limite de profundidade `depth`
  const hitMaxDepth =
    dependencies.some(
      (d) =>
        d.distance === depth && (graph.outgoing.get(d.path)?.size ?? 0) > 0,
    ) ||
    dependents.some(
      (d) =>
        d.distance === depth && (graph.incoming.get(d.path)?.size ?? 0) > 0,
    );

  // A resolução via VFS do compilador é completa no escopo fornecido quando não há
  // erros de sintaxe/configuração, imports dinâmicos opacos, imports relativos quebrados
  // ou truncamento pelo limite de `depth`.
  const isComplete =
    warnings.length === 0 && !hasRelativeUnresolved && !hitMaxDepth;

  return {
    path,
    dependencies,
    dependents,
    tests,
    evidence,
    unresolved,
    warnings,
    complete: isComplete && unresolved.length === 0,
    scopeComplete: isComplete,
    safeToTransform: false,
    scope: "provided_files",
    resolution: "typescript_virtual_filesystem",
  };
}

export function analyzeCompilerContext(ts, { files, path, depth = 3 }) {
  return queryCompilerIndex(buildCompilerIndex(ts, files), path, depth);
}
