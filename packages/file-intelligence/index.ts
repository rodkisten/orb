import ts from "./legacy-compiler.mjs";

export type EdgeKind = "import" | "type_only" | "reexport" | "dynamic_import";

export interface CodeLocation {
  line: number;
  endLine: number;
  snippet: string;
}

export interface FileEdge {
  path: string;
  distance: number;
  kind: EdgeKind;
  symbols: string[];
  locations: CodeLocation[];
}

export interface FileIndexResult {
  sha: string;
  path: string;
  cached?: boolean;
  dependencies: FileEdge[];
  dependents: FileEdge[];
  tests: string[];
  warnings: string[];
}

export function extractCodeLocation(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  contextLines = 0,
  maxChars = 240,
): CodeLocation {
  const fullText = sourceFile.getFullText();
  const startPos = node.getStart(sourceFile);
  const endPos = node.getEnd();

  const { line: startLineZero } =
    sourceFile.getLineAndCharacterOfPosition(startPos);
  const { line: endLineZero } =
    sourceFile.getLineAndCharacterOfPosition(endPos);

  const lineStarts = sourceFile.getLineStarts();
  const totalLines = lineStarts.length;

  const sliceStartLine = Math.max(0, startLineZero - contextLines);
  const sliceEndLine = Math.min(totalLines - 1, endLineZero + contextLines);

  const sliceStartOffset = lineStarts[sliceStartLine] ?? 0;
  const sliceEndOffset =
    sliceEndLine + 1 < totalLines
      ? (lineStarts[sliceEndLine + 1] ?? fullText.length) - 1
      : fullText.length;

  let snippet = fullText.slice(sliceStartOffset, sliceEndOffset).trim();
  if (snippet.length > maxChars) {
    snippet = snippet.slice(0, maxChars - 1) + "…";
  }

  return {
    line: startLineZero + 1,
    endLine: endLineZero + 1,
    snippet,
  };
}

export function inspectModuleSpecifiers(
  sourceFile: ts.SourceFile,
  contextLines = 0,
): Array<{
  specifier: string;
  kind: EdgeKind;
  symbols: string[];
  location: CodeLocation;
}> {
  const results: Array<{
    specifier: string;
    kind: EdgeKind;
    symbols: string[];
    location: CodeLocation;
  }> = [];

  function visit(node: ts.Node) {
    // 1. import ... from "..."
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const symbols: string[] = [];
      const clause = node.importClause;

      if (clause?.name) symbols.push(clause.name.text);
      if (clause?.namedBindings) {
        if (ts.isNamespaceImport(clause.namedBindings)) {
          symbols.push(`* as ${clause.namedBindings.name.text}`);
        } else if (ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) {
            symbols.push(
              el.propertyName
                ? `${el.propertyName.text} as ${el.name.text}`
                : el.name.text,
            );
          }
        }
      }

      results.push({
        specifier: node.moduleSpecifier.text,
        kind: clause?.isTypeOnly ? "type_only" : "import",
        symbols,
        location: extractCodeLocation(sourceFile, node, contextLines),
      });
    }

    // 2. export ... from "..."
    if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const symbols: string[] = [];
      if (node.exportClause && ts.isNamedExports(node.exportClause)) {
        for (const el of node.exportClause.elements) {
          symbols.push(
            el.propertyName
              ? `${el.propertyName.text} as ${el.name.text}`
              : el.name.text,
          );
        }
      } else {
        symbols.push("*");
      }

      results.push({
        specifier: node.moduleSpecifier.text,
        kind: node.isTypeOnly ? "type_only" : "reexport",
        symbols,
        location: extractCodeLocation(sourceFile, node, contextLines),
      });
    }

    // 3. import("...")
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      results.push({
        specifier: node.arguments[0].text,
        kind: "dynamic_import",
        symbols: ["*"],
        location: extractCodeLocation(sourceFile, node, contextLines),
      });
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return results;
}
