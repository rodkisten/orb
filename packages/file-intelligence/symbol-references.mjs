import { relative, isAbsolute } from "node:path";

export function createSymbolReferenceIndex(ts, program, root) {
  const checker = program.getTypeChecker();
  const references = new Map();

  function canonical(symbol) {
    return symbol && symbol.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol)
      : symbol;
  }

  for (const file of program.getSourceFiles()) {
    const path = relative(root, file.fileName);

    if (
      file.isDeclarationFile ||
      path === ".." ||
      path.startsWith("../") ||
      isAbsolute(path) ||
      path.split("/").includes("node_modules")
    )
      continue;

    function visit(node) {
      if (ts.isIdentifier(node)) {
        const symbol = canonical(checker.getSymbolAtLocation(node));

        if (symbol && !symbol.declarations?.some((d) => d.name === node)) {
          const parent = node.parent;
          const expression =
            ts.isPropertyAccessExpression(parent) && parent.name === node
              ? parent
              : node;
          const kind =
            ts.isCallExpression(expression.parent) &&
            expression.parent.expression === expression
              ? "call"
              : ts.isExportSpecifier(parent)
                ? "reexport"
                : ts.isImportSpecifier(parent) || ts.isImportClause(parent)
                  ? "import"
                  : "reference";
          const pos = file.getLineAndCharacterOfPosition(node.getStart(file));
          const entry = references.get(symbol) ?? { total: 0, items: [] };

          entry.total++;

          if (entry.items.length < 30)
            entry.items.push({
              path,
              line: pos.line + 1,
              column: pos.character + 1,
              kind,
            });

          references.set(symbol, entry);
        }
      }

      ts.forEachChild(node, visit);
    }
    visit(file);
  }

  return (node) => {
    const symbol = canonical(checker.getSymbolAtLocation(node));
    const entry = references.get(symbol) ?? { total: 0, items: [] };

    return {
      ...entry,
      complete: false,
      scope: "typescript_program",
      truncated: entry.total > entry.items.length,
    };
  };
}
