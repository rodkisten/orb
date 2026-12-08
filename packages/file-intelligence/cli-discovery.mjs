/** Discover literal CLI flag evidence without executing or rewriting source. */
export function inspectCli(ts, path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const host = ts.createCompilerHost({ noLib: true, noResolve: true });
  host.getSourceFile = name => name === path ? file : undefined;
  const program = ts.createProgram([path], { noLib: true, noResolve: true, allowJs: true }, host);
  const checker = program.getTypeChecker();
  const symbol = node => checker.getSymbolAtLocation(node);
  const bindings = new Set();
  const nodes = [];
  function collect(node) {
    nodes.push(node);
    ts.forEachChild(node, collect);
  }
  collect(file);
  function isSource(node) {
    return node && ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "slice" &&
      node.expression.expression.getText(file) === "process.argv" &&
      node.arguments.length === 1 && node.arguments[0].getText(file) === "2";
  }
  function tracked(node) {
    return !!node && (isSource(node) ||
      (ts.isIdentifier(node) && bindings.has(symbol(node))));
  }
  function bind(node) {
    const key = symbol(node);
    if (!key || bindings.has(key)) return false;
    bindings.add(key);
    return true;
  }
  // Fixed-point propagation through local aliases and direct function calls.
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of nodes) {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
          tracked(node.initializer)) {
        if (bind(node.name)) changed = true;
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const declaration = symbol(node.expression)?.valueDeclaration;
        if (!declaration || !ts.isFunctionDeclaration(declaration)) continue;
        declaration.parameters.forEach((parameter, index) => {
          if (ts.isIdentifier(parameter.name) && tracked(node.arguments[index]) &&
              bind(parameter.name)) changed = true;
        });
      }
    }
  }
  const evidence = [];
  const warnings = [];
  function add(node, kind, name, valueType) {
    evidence.push({
      kind, name, valueType, confidence: "inferred",
      evidence: [{ file: path, start: node.getStart(file), end: node.end, pattern: kind }],
    });
  }
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const { expression, name } = node.expression;
      if (name.text === "slice" && expression.getText(file) === "process.argv" &&
          node.arguments.length === 1 && node.arguments[0].getText(file) === "2") {
        add(node, "argv-source", "process.argv", "unknown");
      }
      if (name.text === "includes" && tracked(expression) &&
          node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0]) &&
          /^--[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(node.arguments[0].text)) {
        add(node, "flag-candidate", node.arguments[0].text, "boolean");
      }
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if ([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(op)) {
        for (const [left, right] of [[node.left, node.right], [node.right, node.left]]) {
          if (ts.isElementAccessExpression(left) && tracked(left.expression) &&
              ts.isStringLiteralLike(right) && /^--[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(right.text)) {
            add(node, "flag-candidate", right.text, "unknown");
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  for (const diagnostic of file.parseDiagnostics ?? []) {
    warnings.push({ code: "CLI008", reason: "parse_diagnostic", diagnostic: diagnostic.code });
  }
  return { path, evidence, warnings, complete: false, safeToRewrite: false };
}
