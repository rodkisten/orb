/** Build a graph from parser-provided import/export references. No source execution. */
export function buildDependencyGraph(files, references, aliases = {}) {
  // Normaliza barras e remove `./` inicial para garantir comparação consistente
  // entre `files`, `reference.from` e caminhos resolvidos.
  function normalize(path) {
    if (typeof path !== "string") return null;
    const parts = [];
    for (const part of path.replace(/\\/g, "/").split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") {
        if (!parts.length) return null;
        parts.pop();
      } else {
        parts.push(part);
      }
    }
    return parts.join("/");
  }

  // Mapeia caminho normalizado -> caminho original fornecido em `files`
  // para preservar exatamente as strings de entrada no grafo retornado.
  const normalizedToOriginal = new Map();
  for (const file of files) {
    const norm = normalize(file);
    if (norm !== null && !normalizedToOriginal.has(norm)) {
      normalizedToOriginal.set(norm, file);
    }
  }

  const paths = new Set(normalizedToOriginal.values());
  const outgoing = new Map(files.map((path) => [path, new Set()]));
  const incoming = new Map(files.map((path) => [path, new Set()]));
  const unresolved = [];
  const seenUnresolved = new Set();

  // Ordem de prioridade padrão do TypeScript/Node (TS antes de JS para resolução de fontes).
  const extensions = [
    ".ts",
    ".tsx",
    ".mts",
    ".cts",
    ".d.ts",
    ".d.mts",
    ".d.cts",
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
    ".json",
  ];

  // Pré-processa aliases uma única vez, suportando tanto prefixos simples (`@app`)
  // quanto curingas estilo tsconfig (`@app/*`: `src/app/*`), ordenados do mais específico para o mais genérico.
  const parsedAliases = Object.entries(aliases)
    .map(([rawPrefix, rawRoots]) => {
      const hasWildcard = rawPrefix.endsWith("/*");
      const prefix = hasWildcard
        ? rawPrefix.slice(0, -2)
        : rawPrefix.replace(/\/+$/, "");
      const roots = (Array.isArray(rawRoots) ? rawRoots : [rawRoots]).map((r) =>
        hasWildcard && r.endsWith("/*")
          ? r.slice(0, -2)
          : r.replace(/\/+$/, ""),
      );
      return {
        prefix,
        roots,
        exactOnly: rawPrefix.endsWith("*") && !hasWildcard,
      };
    })
    .sort((a, b) => b.prefix.length - a.prefix.length);

  function resolve(fromOriginal, specifier) {
    if (!specifier || typeof specifier !== "string") return null;

    const fromNorm = normalize(fromOriginal);
    if (fromNorm === null) return null;

    const candidates = [];

    if (
      specifier === "." ||
      specifier === ".." ||
      specifier.startsWith("./") ||
      specifier.startsWith("../")
    ) {
      const dir = fromNorm.includes("/")
        ? fromNorm.slice(0, fromNorm.lastIndexOf("/"))
        : "";
      candidates.push(dir ? `${dir}/${specifier}` : specifier);
    } else {
      for (const { prefix, roots, exactOnly } of parsedAliases) {
        // Evita falsos positivos onde `@app` casaria com `@apple/utils`:
        // exige correspondência exata ou separador `/` logo após o prefixo.
        const matches = exactOnly
          ? specifier === prefix
          : specifier === prefix || specifier.startsWith(prefix + "/");

        if (matches) {
          const rest = specifier.slice(prefix.length); // "" ou "/subpath"
          for (const root of roots) {
            candidates.push(root ? root + rest : rest.replace(/^\/+/, ""));
          }
          // Não usamos `break` aqui: se múltiplos aliases/fallbacks existirem,
          // testamos os candidatos em ordem de especificidade.
        }
      }
    }

    for (const candidate of candidates) {
      const base = normalize(candidate);
      if (base === null) continue;

      // Remove extensões JS/ESM emitidas para mapear de volta ao fonte TS
      // (ex: `import './foo.js'` -> encontra `foo.ts` ou `foo.tsx`).
      const stem = base.replace(/\.(?:mjs|cjs|js|jsx)$/, "");

      // Se `base === ''` (ex: `import '.'` dentro de um arquivo na raiz do projeto),
      // o arquivo índice deve ser `'index' + ext`, e não `'/index' + ext`.
      const indexPrefix = base ? `${base}/index` : "index";

      const probes = [
        ...(base ? [base] : []),
        ...(stem ? extensions.map((ext) => stem + ext) : []),
        ...extensions.map((ext) => indexPrefix + ext),
      ];

      for (const probe of probes) {
        const matchedOriginal = normalizedToOriginal.get(probe);
        if (matchedOriginal !== undefined) {
          return matchedOriginal;
        }
      }
    }

    return null;
  }

  for (const reference of references) {
    if (!reference || typeof reference.from !== "string") continue;

    const fromNorm = normalize(reference.from);
    const fromOriginal =
      fromNorm !== null ? normalizedToOriginal.get(fromNorm) : undefined;
    if (!fromOriginal) continue;

    const target = resolve(fromOriginal, reference.specifier);
    if (!target) {
      // Evita registrar múltiplas vezes exatamente o mesmo (from, specifier) não resolvido
      // quando um arquivo tem vários imports do mesmo módulo ausente.
      const key = `${fromOriginal}\0${reference.specifier}`;
      if (!seenUnresolved.has(key)) {
        seenUnresolved.add(key);
        unresolved.push(reference);
      }
      continue;
    }

    // Ignora auto-importação (um arquivo importando a si mesmo) para não poluir
    // arestas de entrada/saída nem distorcer métricas de acoplamento.
    if (target === fromOriginal) continue;

    outgoing.get(fromOriginal).add(target);
    incoming.get(target).add(fromOriginal);
  }

  return { outgoing, incoming, unresolved };
}

export function walkDependencies(
  graph,
  path,
  direction = "incoming",
  depth = 3,
) {
  if (!Number.isInteger(depth) || depth < 1 || depth > 5) {
    throw new RangeError("Depth must be 1–5");
  }
  if (direction !== "incoming" && direction !== "outgoing") {
    throw new Error("Invalid direction");
  }
  if (!graph || !graph[direction] || !(graph[direction] instanceof Map)) {
    throw new TypeError("Invalid dependency graph");
  }

  const edges = graph[direction];
  if (!edges.has(path)) return [];

  const visited = new Set([path]);
  const queue = [{ path, distance: 0, via: [path] }];
  const result = [];

  for (let i = 0; i < queue.length; i++) {
    const current = queue[i];
    if (current.distance >= depth) continue;

    // Ordenação alfabética garante travessia BFS determinística (caminhos `via` estáveis)
    // independentemente da ordem de inserção das referências.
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

  // 1. Testes confirmados via grafo de dependências (importam direta ou transitivamente `path`).
  const related = walkDependencies(graph, path, "incoming", depth)
    .filter((entry) => isTest(entry.path))
    .map((entry) => ({
      ...entry,
      confirmed: true,
      evidence: "dependency_path",
    }));

  const known = new Set(related.map((entry) => entry.path));

  // Extrai o nome-base limpo (tratando `.d.ts` antes de extensões simples)
  // e o diretório pai significativo (ignorando pastas de teste como `__tests__`).
  const extractIdentity = (filePath) => {
    const parts = filePath.replace(/\\/g, "/").split("/");
    const fileName = parts.pop() ?? "";
    const stem = fileName
      .replace(/\.d\.[cm]?ts$/, "")
      .replace(/\.[^.]+$/, "")
      .replace(/\.(?:test|spec)$/, "");

    // Encontra a pasta imediatamente anterior que não seja um diretório genérico de testes
    let parentDir = "";
    for (let i = parts.length - 1; i >= 0; i--) {
      if (!/^(?:__tests__|tests?|specs?)$/.test(parts[i])) {
        parentDir = parts[i];
        break;
      }
    }
    return { stem, parentDir };
  };

  // Nomes genéricos como `index.ts` ou `utils.ts` existem em dezenas de pastas;
  // casá-los apenas pelo nome sem conferir a pasta pai gera falsos positivos.
  const genericStems = new Set([
    "index",
    "main",
    "mod",
    "types",
    "constants",
    "utils",
    "helpers",
  ]);
  const targetId = extractIdentity(path);

  if (!targetId.stem) return related;

  // 2. Testes inferidos por convenção de nomenclatura (útil para testes dinâmicos,
  // re-exports barrel não rastreados ou imports ainda não escritos).
  const conventionMatches = [];
  for (const candidate of graph.incoming.keys()) {
    if (candidate === path || known.has(candidate) || !isTest(candidate))
      continue;

    const candId = extractIdentity(candidate);
    if (candId.stem !== targetId.stem) continue;

    // Se o arquivo alvo tem nome genérico (ex: `auth/index.ts`), exige que o teste
    // esteja associado à mesma pasta funcional (ex: `auth/__tests__/index.test.ts`).
    if (
      genericStems.has(targetId.stem) &&
      candId.parentDir !== targetId.parentDir
    ) {
      continue;
    }

    conventionMatches.push({
      path: candidate,
      distance: null,
      via: [],
      confirmed: false,
      evidence: "filename_convention",
    });
  }

  // Ordena resultados por convenção para manter saída determinística
  conventionMatches.sort((a, b) => a.path.localeCompare(b.path));
  related.push(...conventionMatches);

  return related;
}
