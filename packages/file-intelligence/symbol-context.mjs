import { assessExtraction } from "./extraction-safety.mjs";
import { analyzeBlockUsage } from "./data-flow.mjs";
import { createSymbolReferenceIndex } from "./symbol-references.mjs";
import { createRequire } from "node:module";
import { realpathSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";

export function createContextEngine(root) {
  const require = createRequire(resolve(root, "apps/api/package.json"));
  const ts = require("typescript");
  const cache = new Map();
  const programs = new Map();
  const referenceIndexes = new Map();
  const symbolContexts = new WeakMap();
  const base = realpathSync(root);

  return (diagnostic) => {
    if (!diagnostic.file || !diagnostic.line) return null;

    const path = realpathSync(resolve(base, diagnostic.file));
    const rel = relative(base, path);

    if (rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return null;

    if (!/\.[cm]?[jt]sx?$/.test(path)) return null;

    if (!cache.has(path)) {
      const config = ts.findConfigFile(resolve(path, ".."), ts.sys.fileExists);
      const key = config ?? path;

      if (!programs.has(key) || !programs.get(key).getSourceFile(path)) {
        const parsed = config
          ? ts.getParsedCommandLineOfConfigFile(
              config,
              {},
              {
                ...ts.sys,
                onUnRecoverableConfigFileDiagnostic: () => {},
              },
            )
          : null;

        programs.set(
          key,
          ts.createProgram({
            rootNames: [
              ...new Set([
                ...(parsed?.fileNames ?? []),
                ...(programs.get(key)?.getRootFileNames() ?? []),
                path,
              ]),
            ],
            oldProgram: programs.get(key),
            options: { ...(parsed?.options ?? {}), noEmit: true },
          }),
        );
      }

      const program = programs.get(key);
      const source = program.getSourceFile(path);

      if (!source) return null;

      cache.set(path, { source, checker: program.getTypeChecker(), program });
    }

    const { source: file, checker, program } = cache.get(path);
    const position = file.getPositionOfLineAndCharacter(
      diagnostic.line - 1,
      Math.max(0, (diagnostic.column ?? 1) - 1),
    );

    let symbol;

    function locate(node) {
      if (position < node.getFullStart() || position >= node.end) return;

      if (ts.isFunctionLike(node) && node.body) symbol = node;

      ts.forEachChild(node, locate);
    }
    locate(file);

    if (!symbol) return null;

    if (symbolContexts.has(symbol)) return symbolContexts.get(symbol);

    const decisions = [];
    const extractionCandidates = [];

    function inspect(node) {
      if (node !== symbol && ts.isFunctionLike(node)) return;

      if (
        ts.isIfStatement(node) ||
        ts.isConditionalExpression(node) ||
        ts.isCaseClause(node) ||
        ts.isIterationStatement(node, false) ||
        ts.isCatchClause(node)
      ) {
        const start = node.getStart(file);

        decisions.push({
          kind: ts.SyntaxKind[node.kind],
          line: file.getLineAndCharacterOfPosition(start).line + 1,
          source: node.getText(file).slice(0, 400),
        });
      }

      if (
        ts.isBlock(node) &&
        node !== symbol.body &&
        node.statements.length >= 3
      ) {
        const identifiers = new Set();
        const hazards = new Set();
        const captures = new Map();

        function collect(child) {
          if (ts.isIdentifier(child)) {
            identifiers.add(child.text);

            const binding = checker.getSymbolAtLocation(child);
            const declarations = binding?.declarations ?? [];
            const lexical = declarations.filter(
              (d) =>
                ts.isVariableDeclaration(d) ||
                ts.isParameter(d) ||
                ts.isBindingElement(d) ||
                ts.isFunctionDeclaration(d) ||
                ts.isImportSpecifier(d) ||
                ts.isImportClause(d) ||
                ts.isNamespaceImport(d),
            );

            if (
              lexical.length &&
              !lexical.some(
                (d) =>
                  d.getSourceFile() === file &&
                  d.pos >= node.pos &&
                  d.end <= node.end,
              )
            ) {
              captures.set(child.text, {
                name: child.text,
                type: checker
                  .typeToString(checker.getTypeAtLocation(child))
                  .slice(0, 300),
                scope: lexical.some(
                  (d) =>
                    d.getSourceFile() === file &&
                    d.pos >= symbol.pos &&
                    d.end <= symbol.end,
                )
                  ? "enclosing-function"
                  : "external",
              });
            }
          }

          if (
            ts.isReturnStatement(child) ||
            ts.isBreakStatement(child) ||
            ts.isContinueStatement(child) ||
            ts.isAwaitExpression(child) ||
            ts.isYieldExpression(child) ||
            child.kind === ts.SyntaxKind.ThisKeyword
          )
            hazards.add(ts.SyntaxKind[child.kind]);

          ts.forEachChild(child, collect);
        }
        collect(node);

        const start = node.getStart(file);
        const source = node.getText(file);

        extractionCandidates.push({
          line: file.getLineAndCharacterOfPosition(start).line + 1,
          endLine: file.getLineAndCharacterOfPosition(node.end).line + 1,
          statements: node.statements.length,
          identifiers: [...identifiers].slice(0, 50),
          hazards: [...hazards],
          captures: [...captures.values()].slice(0, 50),
          dataFlow: analyzeBlockUsage(ts, checker, node, symbol),
          source: source.length <= 3000 ? source : null,
          status: "requires-semantic-review",
        });
      }

      ts.forEachChild(node, inspect);
    }
    inspect(symbol);

    const source = symbol.getText(file);
    const nameNode =
      symbol.name ??
      (ts.isVariableDeclaration(symbol.parent) ? symbol.parent.name : null);

    if (!referenceIndexes.has(program))
      referenceIndexes.set(
        program,
        createSymbolReferenceIndex(ts, program, base),
      );

    const consumers = nameNode ? referenceIndexes.get(program)(nameNode) : null;
    const result = {
      name:
        symbol.name?.getText(file) ??
        (ts.isVariableDeclaration(symbol.parent)
          ? symbol.parent.name.getText(file)
          : null),
      kind: ts.SyntaxKind[symbol.kind],
      consumers,
      signature: file.text
        .slice(symbol.getStart(file), symbol.body.getStart(file))
        .slice(0, 1500),
      source: source.length <= 6000 ? source : null,
      sourceTruncated: source.length > 6000,
      decisions: decisions.slice(0, 20),
      decisionCount: decisions.length,
      extractionCandidates: extractionCandidates
        .sort((a, b) => b.statements - a.statements)
        .slice(0, 5)
        .map((candidate) => ({
          ...candidate,
          safety: assessExtraction(candidate),
        })),
    };

    symbolContexts.set(symbol, result);

    return result;
  };
}
