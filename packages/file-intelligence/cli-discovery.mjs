/** Discover literal CLI flag evidence without executing or rewriting source. */
export function inspectCli(ts, path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const host = ts.createCompilerHost({ noLib: true, noResolve: true });
  host.getSourceFile = (name) => (name === path ? file : undefined);
  const program = ts.createProgram(
    [path],
    { noLib: true, noResolve: true, allowJs: true },
    host,
  );
  const checker = program.getTypeChecker();
  const symbol = (node) => checker.getSymbolAtLocation(node);
  const bindings = new Set();
  const nodes = [];
  function collect(node) {
    nodes.push(node);
    ts.forEachChild(node, collect);
  }
  collect(file);
  function isSource(node) {
    return (
      node &&
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "slice" &&
      node.expression.expression.getText(file) === "process.argv" &&
      node.arguments.length === 1 &&
      node.arguments[0].getText(file) === "2"
    );
  }
  function tracked(node) {
    return (
      !!node &&
      (isSource(node) || (ts.isIdentifier(node) && bindings.has(symbol(node))))
    );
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
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        tracked(node.initializer)
      ) {
        if (bind(node.name)) changed = true;
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const declaration = symbol(node.expression)?.valueDeclaration;
        if (!declaration || !ts.isFunctionDeclaration(declaration)) continue;
        declaration.parameters.forEach((parameter, index) => {
          if (
            ts.isIdentifier(parameter.name) &&
            tracked(node.arguments[index]) &&
            bind(parameter.name)
          )
            changed = true;
        });
      }
    }
  }
  const evidence = [];
  const warnings = [];
  function add(node, kind, name, valueType) {
    evidence.push({
      kind,
      name,
      valueType,
      confidence: "inferred",
      evidence: [
        {
          file: path,
          start: node.getStart(file),
          end: node.end,
          pattern: kind,
        },
      ],
    });
  }
  const flagPattern = /^--[a-zA-Z0-9][a-zA-Z0-9_-]*$/;
  function indexLookup(node) {
    if (
      !node ||
      !ts.isCallExpression(node) ||
      !ts.isPropertyAccessExpression(node.expression)
    )
      return null;
    const { expression, name } = node.expression;
    const flag = node.arguments[0];
    return name.text === "indexOf" &&
      tracked(expression) &&
      node.arguments.length === 1 &&
      ts.isStringLiteralLike(flag) &&
      flagPattern.test(flag.text)
      ? { flag: flag.text, receiver: expression }
      : null;
  }
  function lookupFromIndex(node) {
    const direct = indexLookup(node);
    if (direct) return direct;
    if (!ts.isIdentifier(node)) return null;
    const declaration = symbol(node)?.valueDeclaration;
    if (
      !declaration ||
      !ts.isVariableDeclaration(declaration) ||
      !(declaration.parent.flags & ts.NodeFlags.Const)
    )
      return null;
    return indexLookup(declaration.initializer);
  }
  function sameReceiver(a, b) {
    return (
      ts.isIdentifier(a) &&
      ts.isIdentifier(b) &&
      !!symbol(a) &&
      symbol(a) === symbol(b)
    );
  }
  function property(object, name) {
    if (!object || !ts.isObjectLiteralExpression(object)) return undefined;
    const matches = object.properties.filter(
      (p) =>
        ts.isPropertyAssignment(p) &&
        (ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name)) &&
        p.name.text === name,
    );
    return matches.length === 1 ? matches[0].initializer : undefined;
  }
  function isNativeParser(node) {
    if (!ts.isIdentifier(node)) return false;
    const declaration = symbol(node)?.declarations?.[0];
    if (!declaration || !ts.isImportSpecifier(declaration)) return false;
    const imported = declaration.propertyName ?? declaration.name;
    const module = declaration.parent.parent.parent.moduleSpecifier;
    return (
      imported.text === "parseArgs" &&
      module &&
      ts.isStringLiteralLike(module) &&
      ["node:util", "util"].includes(module.text)
    );
  }
  function inspectNative(node) {
    if (!ts.isCallExpression(node) || !isNativeParser(node.expression)) return;
    const config = node.arguments[0];
    const options = property(config, "options");
    if (!options || !ts.isObjectLiteralExpression(options)) {
      warnings.push({ code: "CLI008", reason: "dynamic_parse_args_options" });
      return;
    }
    for (const option of options.properties) {
      if (
        !ts.isPropertyAssignment(option) ||
        !(ts.isIdentifier(option.name) || ts.isStringLiteralLike(option.name))
      )
        continue;
      const type = property(option.initializer, "type");
      const flag = "--" + option.name.text;
      if (
        !flagPattern.test(flag) ||
        !type ||
        !ts.isStringLiteralLike(type) ||
        !["string", "boolean"].includes(type.text)
      )
        continue;
      add(option, "native-option", flag, type.text);
    }
  }
  function visit(node) {
    inspectNative(node);
    if (ts.isElementAccessExpression(node) && tracked(node.expression)) {
      const index = node.argumentExpression;
      if (
        ts.isBinaryExpression(index) &&
        index.operatorToken.kind === ts.SyntaxKind.PlusToken
      ) {
        const lookup = lookupFromIndex(index.left);
        if (
          lookup &&
          ts.isNumericLiteral(index.right) &&
          index.right.text === "1" &&
          sameReceiver(node.expression, lookup.receiver)
        ) {
          add(node, "flag-value-candidate", lookup.flag, "string");
        }
      }
    }
    if (
      ts.isSwitchStatement(node) &&
      ts.isElementAccessExpression(node.expression) &&
      tracked(node.expression.expression) &&
      ts.isNumericLiteral(node.expression.argumentExpression) &&
      node.expression.argumentExpression.text === "0"
    ) {
      for (const clause of node.caseBlock.clauses) {
        if (
          ts.isCaseClause(clause) &&
          ts.isStringLiteralLike(clause.expression) &&
          /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(clause.expression.text)
        ) {
          add(clause, "command-candidate", clause.expression.text, "unknown");
        }
      }
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression)
    ) {
      const { expression, name } = node.expression;
      if (
        name.text === "slice" &&
        expression.getText(file) === "process.argv" &&
        node.arguments.length === 1 &&
        node.arguments[0].getText(file) === "2"
      ) {
        add(node, "argv-source", "process.argv", "unknown");
      }
      if (
        name.text === "includes" &&
        tracked(expression) &&
        node.arguments.length === 1 &&
        ts.isStringLiteralLike(node.arguments[0]) &&
        /^--[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(node.arguments[0].text)
      ) {
        add(node, "flag-candidate", node.arguments[0].text, "unknown");
      }
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (
        [
          ts.SyntaxKind.EqualsEqualsEqualsToken,
          ts.SyntaxKind.ExclamationEqualsEqualsToken,
        ].includes(op)
      ) {
        for (const [left, right] of [
          [node.left, node.right],
          [node.right, node.left],
        ]) {
          if (
            ts.isElementAccessExpression(left) &&
            tracked(left.expression) &&
            ts.isStringLiteralLike(right) &&
            /^--[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(right.text)
          ) {
            add(node, "flag-candidate", right.text, "unknown");
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  for (const diagnostic of file.parseDiagnostics ?? []) {
    warnings.push({
      code: "CLI008",
      reason: "parse_diagnostic",
      diagnostic: diagnostic.code,
    });
  }
  return { path, evidence, warnings, complete: false, safeToRewrite: false };
}
