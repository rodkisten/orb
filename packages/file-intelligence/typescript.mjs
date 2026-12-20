import {
  buildDependencyGraph,
  discoverTests,
  walkDependencies,
} from "./dependencies.mjs";

/** Inject the installed TypeScript compiler from the runner; never execute source. */
export function extractReferences(ts, path, source) {
  if (typeof source !== "string") {
    return {
      references: [],
      warnings: [{ path, reason: "invalid_source" }],
    };
  }

  // O 5º argumento (scriptKind = undefined) instrui o TypeScript a inferir
  // automaticamente TSX/JSX/CTS/MTS a partir da extensão de `path`.
  const file = ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    undefined,
  );
  const references = [];
  const warnings = [];

  function lineOf(node) {
    return file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  }

  function add(node, kind) {
    if (!node || !ts.isStringLiteralLike(node)) return;
    references.push({
      from: path,
      specifier: node.text,
      kind,
      line: lineOf(node),
    });
  }

  // Captura diretivas triple-slash (`/// <reference path="./types.d.ts" />`),
  // que ficam nos metadados do SourceFile e não aparecem na travessia `forEachChild`.
  for (const ref of file.referencedFiles ?? []) {
    if (ref?.fileName) {
      const line = file.getLineAndCharacterOfPosition(ref.pos).line + 1;
      references.push({
        from: path,
        specifier: ref.fileName,
        kind: "reference_directive",
        line,
      });
    }
  }

  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      add(node.moduleSpecifier, "import");
    } else if (ts.isExportDeclaration(node)) {
      add(node.moduleSpecifier, "export");
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      add(node.moduleReference.expression, "import");
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument)
    ) {
      add(node.argument.literal, "type");
    } else if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const firstArg = node.arguments[0];

      // 1. Dynamic import: `import('./mod')`
      if (expr.kind === ts.SyntaxKind.ImportKeyword) {
        if (firstArg && ts.isStringLiteralLike(firstArg)) {
          add(firstArg, "dynamic_import");
        } else {
          warnings.push({
            path,
            reason: "nonliteral_dynamic_import",
            line: lineOf(node),
          });
        }
      }
      // 2. CommonJS require: `require('./mod')`
      else if (ts.isIdentifier(expr) && expr.text === "require") {
        if (firstArg && ts.isStringLiteralLike(firstArg)) {
          add(firstArg, "require");
        } else {
          warnings.push({
            path,
            reason: "nonliteral_require",
            line: lineOf(node),
          });
        }
      }
      // 3. `require.resolve('./mod')`
      else if (
        ts.isPropertyAccessExpression(expr) &&
        ts.isIdentifier(expr.expression) &&
        expr.expression.text === "require" &&
        expr.name.text === "resolve"
      ) {
        if (firstArg && ts.isStringLiteralLike(firstArg)) {
          add(firstArg, "require");
        } else {
          warnings.push({
            path,
            reason: "nonliteral_require",
            line: lineOf(node),
          });
        }
      }
      // 4. ESM `import.meta.resolve('./mod')`
      else if (
        ts.isPropertyAccessExpression(expr) &&
        ts.isMetaProperty(expr.expression) &&
        expr.expression.keywordToken === ts.SyntaxKind.ImportKeyword &&
        expr.expression.name.text === "meta" &&
        expr.name.text === "resolve"
      ) {
        if (firstArg && ts.isStringLiteralLike(firstArg)) {
          add(firstArg, "dynamic_import");
        } else {
          warnings.push({
            path,
            reason: "nonliteral_dynamic_import",
            line: lineOf(node),
          });
        }
      }
    }

    ts.forEachChild(node, visit);
  }
  visit(file);

  for (const diagnostic of file.parseDiagnostics ?? []) {
    const line =
      typeof diagnostic.start === "number"
        ? file.getLineAndCharacterOfPosition(diagnostic.start).line + 1
        : undefined;
    warnings.push({
      path,
      reason: "parse_diagnostic",
      code: diagnostic.code,
      ...(line !== undefined ? { line } : {}),
    });
  }

  return { references, warnings };
}

export function analyzeFileContext(
  ts,
  { files, path, aliases = {}, depth = 3 },
) {
  if (!files || typeof files !== "object" || !Object.hasOwn(files, path)) {
    throw new Error("Target file unavailable");
  }

  const references = [];
  const warnings = [];

  for (const [name, source] of Object.entries(files)) {
    // Inclui arquivos JS/TS e declarações `.d.ts`/`.d.mts`/`.d.cts` (cobertos pelo regex)
    if (!/\.[cm]?[jt]sx?$/.test(name)) continue;
    const result = extractReferences(ts, name, source);
    references.push(...result.references);
    warnings.push(...result.warnings);
  }

  const fileList = Object.keys(files);
  const graph = buildDependencyGraph(fileList, references, aliases);

  const dependencies = walkDependencies(graph, path, "outgoing", depth);
  const dependents = walkDependencies(graph, path, "incoming", depth);
  const tests = discoverTests(graph, path, depth);

  // Verifica se algum especificador não resolvido era um import interno/relativo
  // ou aliased (pacotes externos como 'react' ou 'node:fs' são esperados fora de `files`).
  const aliasPrefixes = Object.keys(aliases).map((k) =>
    k.endsWith("/*") ? k.slice(0, -2) : k.replace(/\/+$/, ""),
  );
  const hasInternalUnresolved = graph.unresolved.some((ref) => {
    const spec = ref.specifier;
    if (
      spec === "." ||
      spec === ".." ||
      spec.startsWith("./") ||
      spec.startsWith("../")
    ) {
      return true;
    }
    return aliasPrefixes.some(
      (prefix) => spec === prefix || spec.startsWith(prefix + "/"),
    );
  });

  // Verifica se a travessia atingiu a profundidade máxima com possíveis nós além de `depth`
  const hitMaxDepth =
    dependencies.some(
      (d) =>
        d.distance === depth && (graph.outgoing.get(d.path)?.size ?? 0) > 0,
    ) ||
    dependents.some(
      (d) =>
        d.distance === depth && (graph.incoming.get(d.path)?.size ?? 0) > 0,
    );

  // A análise do contexto é completa dentro de `provided_files` quando não há
  // avisos de imports dinâmicos/erros de parse, imports internos quebrados ou corte por profundidade.
  const isComplete =
    warnings.length === 0 && !hasInternalUnresolved && !hitMaxDepth;

  return {
    path,
    dependencies,
    dependents,
    tests,
    unresolved: graph.unresolved,
    warnings,
    complete: false,
    scopeComplete: isComplete,
    safeToTransform: false,
    scope: "provided_files",
    resolution: "heuristic",
  };
}
