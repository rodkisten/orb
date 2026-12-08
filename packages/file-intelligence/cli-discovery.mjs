/** Discover literal CLI flag evidence without executing or rewriting source. */
export function inspectCli(ts, path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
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
      if (name.text === "includes" && ts.isIdentifier(expression) &&
          node.arguments.length === 1 && ts.isStringLiteralLike(node.arguments[0]) &&
          /^--[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(node.arguments[0].text)) {
        add(node, "flag-candidate", node.arguments[0].text, "unknown");
      }
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if ([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(op)) {
        for (const [left, right] of [[node.left, node.right], [node.right, node.left]]) {
          if (ts.isElementAccessExpression(left) && ts.isIdentifier(left.expression) &&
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
