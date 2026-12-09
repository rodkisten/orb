import { createRequire } from 'node:module';
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';

export function createContextEngine(root) {
  const require = createRequire(resolve(root, 'package.json'));
  const ts = require('typescript');
  const cache = new Map();
  const base = realpathSync(root);
  return diagnostic => {
    if (!diagnostic.file || !diagnostic.line) return null;
    const path = realpathSync(resolve(base, diagnostic.file));
    const rel = relative(base, path);
    if (rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return null;
    if (!/\.[cm]?[jt]sx?$/.test(path)) return null;
    if (!cache.has(path)) {
      const source = readFileSync(path, 'utf8');
      cache.set(path, ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true));
    }
    const file = cache.get(path);
    const position = file.getPositionOfLineAndCharacter(diagnostic.line - 1, Math.max(0, (diagnostic.column ?? 1) - 1));
    let symbol;
    function locate(node) {
      if (position < node.getFullStart() || position >= node.end) return;
      if (ts.isFunctionLike(node) && node.body) symbol = node;
      ts.forEachChild(node, locate);
    }
    locate(file);
    if (!symbol) return null;
    const decisions = [];
    function inspect(node) {
      if (node !== symbol && ts.isFunctionLike(node)) return;
      if (ts.isIfStatement(node) || ts.isConditionalExpression(node) ||
          ts.isCaseClause(node) || ts.isIterationStatement(node, false) || ts.isCatchClause(node)) {
        const start = node.getStart(file);
        decisions.push({ kind: ts.SyntaxKind[node.kind], line: file.getLineAndCharacterOfPosition(start).line + 1,
          source: node.getText(file).slice(0, 400) });
      }
      ts.forEachChild(node, inspect);
    }
    inspect(symbol);
    const source = symbol.getText(file);
    return { name: symbol.name?.getText(file) ?? (ts.isVariableDeclaration(symbol.parent) ? symbol.parent.name.getText(file) : null),
      kind: ts.SyntaxKind[symbol.kind],
      signature: file.text.slice(symbol.getStart(file), symbol.body.getStart(file)).slice(0, 1500),
      source: source.length <= 6000 ? source : null,
      sourceTruncated: source.length > 6000,
      decisions: decisions.slice(0, 20), decisionCount: decisions.length };
  };
}
