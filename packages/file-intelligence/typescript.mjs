import {
  buildDependencyGraph,
  discoverTests,
  walkDependencies,
} from "./dependencies.mjs";

/** Inject the installed TypeScript compiler from the runner; never execute source. */
export function extractReferences(ts, path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const references = [];
  const warnings = [];
  function add(node, kind) {
    if (!node || !ts.isStringLiteralLike(node)) return;
    const position = file.getLineAndCharacterOfPosition(node.getStart(file));
    references.push({
      from: path,
      specifier: node.text,
      kind,
      line: position.line + 1,
    });
  }
  function visit(node) {
    if (ts.isImportDeclaration(node)) add(node.moduleSpecifier, "import");
    else if (ts.isExportDeclaration(node)) add(node.moduleSpecifier, "export");
    else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    )
      add(node.moduleReference.expression, "import");
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
      add(node.argument.literal, "type");
    else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        if (node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]))
          add(node.arguments[0], "dynamic_import");
        else warnings.push({ path, reason: "nonliteral_dynamic_import" });
      } else if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === "require"
      ) {
        if (node.arguments[0] && ts.isStringLiteralLike(node.arguments[0]))
          add(node.arguments[0], "require");
        else warnings.push({ path, reason: "nonliteral_require" });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  for (const diagnostic of file.parseDiagnostics ?? [])
    warnings.push({ path, reason: "parse_diagnostic", code: diagnostic.code });
  return { references, warnings };
}

export function analyzeFileContext(
  ts,
  { files, path, aliases = {}, depth = 3 },
) {
  if (!Object.hasOwn(files, path)) throw new Error("Target file unavailable");
  const references = [];
  const warnings = [];
  for (const [name, source] of Object.entries(files)) {
    if (!/\.[cm]?[jt]sx?$/.test(name)) continue;
    const result = extractReferences(ts, name, source);
    references.push(...result.references);
    warnings.push(...result.warnings);
  }
  const graph = buildDependencyGraph(Object.keys(files), references, aliases);
  return {
    path,
    dependencies: walkDependencies(graph, path, "outgoing", depth),
    dependents: walkDependencies(graph, path, "incoming", depth),
    tests: discoverTests(graph, path, depth),
    unresolved: graph.unresolved,
    warnings,
    complete: false,
    scope: "provided_files",
    resolution: "heuristic",
  };
}
