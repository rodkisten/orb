import { assessExtraction } from "./extraction-safety.mjs";
import { analyzeBlockUsage } from "./data-flow.mjs";
import { createSymbolReferenceIndex } from "./symbol-references.mjs";
import { createRequire } from "node:module";
import { existsSync, realpathSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";

export function createContextEngine(root) {
  // Tenta resolver o TypeScript a partir do workspace do projeto e faz fallback
  // para a raiz ou para o próprio módulo caso `apps/api/package.json` não exista.
  function loadTypeScript(baseDir) {
    const candidates = [
      resolve(baseDir, "apps/api/package.json"),
      resolve(baseDir, "package.json"),
    ];
    for (const pkgPath of candidates) {
      if (existsSync(pkgPath)) {
        try {
          return createRequire(pkgPath)("typescript");
        } catch {
          // Continua tentando o próximo candidato
        }
      }
    }
    return createRequire(import.meta.url)("typescript");
  }

  const base = realpathSync(root);
  const ts = loadTypeScript(base);
  const cache = new Map();
  const programs = new Map();
  const referenceIndexes = new Map();
  const symbolContexts = new WeakMap();

  // Extrai o nó identificador que nomeia uma função (declaração, método,
  // variável `const fn = () => {}`, propriedade `{ fn: () => {} }` ou `exports.fn = ...`).
  function resolveFunctionNameNode(fnNode) {
    if (fnNode.name) return fnNode.name;
    const parent = fnNode.parent;
    if (!parent) return null;

    if (ts.isVariableDeclaration(parent) && parent.initializer === fnNode) {
      return ts.isIdentifier(parent.name) ? parent.name : null;
    }
    if (ts.isPropertyAssignment(parent) && parent.initializer === fnNode) {
      return ts.isIdentifier(parent.name) || ts.isStringLiteral(parent.name)
        ? parent.name
        : null;
    }
    if (
      ts.isBinaryExpression(parent) &&
      parent.right === fnNode &&
      parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      if (ts.isIdentifier(parent.left)) return parent.left;
      if (ts.isPropertyAccessExpression(parent.left)) return parent.left.name;
    }
    return null;
  }

  // Verifica se um identificador representa uma referência a valor léxico e não
  // uma anotação de tipo, rótulo de controle ou nome de propriedade acessada (`obj.prop`).
  function isLexicalValueIdentifier(node, stopNode) {
    const parent = node.parent;
    if (!parent) return false;

    let curr = node;
    while (curr && curr !== stopNode) {
      if (ts.isTypeNode(curr)) return false;
      curr = curr.parent;
    }

    if (ts.isPropertyAccessExpression(parent) && parent.name === node) {
      return false;
    }
    if (ts.isPropertyAssignment(parent) && parent.name === node) {
      return false;
    }
    if (
      (ts.isLabeledStatement(parent) ||
        ts.isBreakStatement(parent) ||
        ts.isContinueStatement(parent)) &&
      parent.label === node
    ) {
      return false;
    }
    return true;
  }

  // Verifica se um `break` ou `continue` salta para fora do bloco candidato.
  // Se o alvo do salto está contido dentro do próprio bloco, ele é seguro para extração.
  function jumpsOutsideBlock(jumpNode, candidateBlock) {
    let curr = jumpNode.parent;
    while (curr && curr !== candidateBlock) {
      if (
        !jumpNode.label &&
        (ts.isIterationStatement(curr) || ts.isSwitchStatement(curr))
      ) {
        return false;
      }
      if (
        jumpNode.label &&
        ts.isLabeledStatement(curr) &&
        curr.label.text === jumpNode.label.text
      ) {
        return false;
      }
      curr = curr.parent;
    }
    return true;
  }

  return (diagnostic) => {
    if (
      !diagnostic ||
      typeof diagnostic.file !== "string" ||
      !Number.isInteger(diagnostic.line) ||
      diagnostic.line < 1
    ) {
      return null;
    }

    // `realpathSync` falha se o arquivo não existir no disco; retornamos null em vez de lançar exceção.
    let path;
    try {
      path = realpathSync(resolve(base, diagnostic.file));
    } catch {
      return null;
    }

    const rel = relative(base, path);
    if (
      rel === "" ||
      rel === ".." ||
      rel.startsWith("../") ||
      isAbsolute(rel)
    ) {
      return null;
    }

    if (!/\.[cm]?[jt]sx?$/.test(path)) return null;

    if (!cache.has(path)) {
      const config = ts.findConfigFile(resolve(path, ".."), ts.sys.fileExists);
      const key = config ?? path;
      const existingProgram = programs.get(key);

      if (!existingProgram || !existingProgram.getSourceFile(path)) {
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

        const nextProgram = ts.createProgram({
          rootNames: [
            ...new Set([
              ...(parsed?.fileNames ?? []),
              ...(existingProgram?.getRootFileNames() ?? []),
              path,
            ]),
          ],
          oldProgram: existingProgram,
          options: { ...(parsed?.options ?? {}), noEmit: true },
        });

        programs.set(key, nextProgram);

        // Quando um `Program` é recriado com `oldProgram`, atualiza todas as entradas
        // já em `cache` pertencentes ao mesmo `key` para que `SourceFile` e `TypeChecker`
        // pertençam sempre à mesma instância de `Program`.
        const nextChecker = nextProgram.getTypeChecker();
        for (const [cachedPath, entry] of cache.entries()) {
          if (entry.key === key) {
            const refreshedSource = nextProgram.getSourceFile(cachedPath);
            if (refreshedSource) {
              cache.set(cachedPath, {
                key,
                source: refreshedSource,
                checker: nextChecker,
                program: nextProgram,
              });
            } else {
              cache.delete(cachedPath);
            }
          }
        }
      }

      const program = programs.get(key);
      const source = program.getSourceFile(path);
      if (!source) return null;

      cache.set(path, {
        key,
        source,
        checker: program.getTypeChecker(),
        program,
      });
    }

    const { source: file, checker, program } = cache.get(path);

    // Protege contra números de linha/coluna fora dos limites do arquivo,
    // evitando `RangeError` interno em `getPositionOfLineAndCharacter`.
    const lineStarts = file.getLineStarts();
    const clampedLine = Math.min(
      Math.max(0, diagnostic.line - 1),
      Math.max(0, lineStarts.length - 1),
    );
    const lineStart = lineStarts[clampedLine] ?? 0;
    const nextLineStart =
      clampedLine + 1 < lineStarts.length
        ? lineStarts[clampedLine + 1]
        : file.end;
    const maxChar = Math.max(0, nextLineStart - lineStart);
    const clampedCol = Math.min(
      Math.max(0, (diagnostic.column ?? 1) - 1),
      maxChar,
    );
    const position = file.getPositionOfLineAndCharacter(
      clampedLine,
      clampedCol,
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
    const symbolStart = symbol.getStart(file);

    function inspect(node) {
      // Não atravessa funções aninhadas; elas constituem seu próprio escopo de contexto.
      if (node !== symbol && ts.isFunctionLike(node)) return;

      if (
        ts.isIfStatement(node) ||
        ts.isConditionalExpression(node) ||
        ts.isCaseClause(node) ||
        ts.isIterationStatement(node) ||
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
        const blockStart = node.getStart(file);

        function collect(child) {
          // Se o bloco candidato contiver uma função interna, não percorremos seu corpo
          // para hazards de return/yield/this locais à função interna, mas registramos
          // a presença da closure como hazard de extração.
          if (ts.isFunctionLike(child)) {
            hazards.add(ts.SyntaxKind[child.kind]);
            return;
          }

          if (ts.isIdentifier(child) && isLexicalValueIdentifier(child, node)) {
            identifiers.add(child.text);

            const rawBinding = checker.getSymbolAtLocation(child);
            const binding =
              rawBinding && rawBinding.flags & ts.SymbolFlags.Alias
                ? checker.getAliasedSymbol(rawBinding)
                : rawBinding;

            const declarations = binding?.declarations ?? [];
            const lexical = declarations.filter(
              (d) =>
                ts.isVariableDeclaration(d) ||
                ts.isParameter(d) ||
                ts.isBindingElement(d) ||
                ts.isFunctionDeclaration(d) ||
                ts.isClassDeclaration(d) ||
                ts.isImportSpecifier(d) ||
                ts.isImportClause(d) ||
                ts.isNamespaceImport(d),
            );

            // Usa `getStart(file)` em vez de `.pos` para ignorar comentários/espaços
            // antes da declaração e determinar com precisão se foi declarada dentro do bloco.
            const declaredInsideBlock = lexical.some(
              (d) =>
                d.getSourceFile() === file &&
                d.getStart(file) >= blockStart &&
                d.end <= node.end,
            );

            if (lexical.length && !declaredInsideBlock) {
              // Usa o próprio `ts.Symbol` como chave do Map (em vez de `child.text`)
              // para não colidir símbolos distintos em caso de shadowing.
              if (!captures.has(binding)) {
                const declaredInEnclosingFn = lexical.some(
                  (d) =>
                    d.getSourceFile() === file &&
                    d.getStart(file) >= symbolStart &&
                    d.end <= symbol.end,
                );

                captures.set(binding, {
                  name: child.text,
                  type: checker
                    .typeToString(checker.getTypeAtLocation(child))
                    .slice(0, 300),
                  scope: declaredInEnclosingFn
                    ? "enclosing-function"
                    : "external",
                });
              }
            }
          }

          if (
            ts.isReturnStatement(child) ||
            ts.isThrowStatement(child) ||
            ts.isAwaitExpression(child) ||
            ts.isYieldExpression(child) ||
            child.kind === ts.SyntaxKind.ThisKeyword ||
            child.kind === ts.SyntaxKind.SuperKeyword
          ) {
            hazards.add(ts.SyntaxKind[child.kind]);
          }

          if (
            (ts.isBreakStatement(child) || ts.isContinueStatement(child)) &&
            jumpsOutsideBlock(child, node)
          ) {
            hazards.add(ts.SyntaxKind[child.kind]);
          }

          ts.forEachChild(child, collect);
        }
        collect(node);

        const source = node.getText(file);

        extractionCandidates.push({
          line: file.getLineAndCharacterOfPosition(blockStart).line + 1,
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
    const nameNode = resolveFunctionNameNode(symbol);

    if (!referenceIndexes.has(program)) {
      referenceIndexes.set(
        program,
        createSymbolReferenceIndex(ts, program, base),
      );
    }

    const consumers = nameNode ? referenceIndexes.get(program)(nameNode) : null;
    const result = {
      name: nameNode ? nameNode.getText(file) : null,
      kind: ts.SyntaxKind[symbol.kind],
      consumers,
      signature: file.text
        .slice(symbolStart, symbol.body.getStart(file))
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
