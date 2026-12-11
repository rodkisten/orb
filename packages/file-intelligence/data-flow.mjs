/** Conservative lexical usage analysis; not a control-flow or alias proof. */
export function analyzeBlockUsage(ts, checker, block, enclosing) {
  const bindings = new Map();
  const hazards = new Set();
  const canonical = (node) => checker.getSymbolAtLocation(node);

  function inside(node, region) {
    return (
      node.getSourceFile() === region.getSourceFile() &&
      node.pos >= region.pos &&
      node.end <= region.end
    );
  }
  function visit(node, after = false) {
    if (ts.isFunctionLike(node)) {
      if (!after) hazards.add("nested-function");

      return;
    }

    if (ts.isCallExpression(node) && !after)
      hazards.add("unknown-call-effects");

    if (ts.isIdentifier(node)) {
      const symbol = canonical(node);
      const declarations = symbol?.declarations ?? [];

      if (
        declarations.some(
          (d) =>
            ts.isVariableDeclaration(d) ||
            ts.isParameter(d) ||
            ts.isBindingElement(d),
        )
      ) {
        const entry = bindings.get(symbol) ?? {
          name: node.text,
          local: declarations.some((d) => inside(d, block)),
          reads: 0,
          writes: 0,
          usedAfter: false,
        };

        if (after) {
          if (bindings.has(symbol)) entry.usedAfter = true;
        } else {
          let target = node;

          while (
            (ts.isPropertyAccessExpression(target.parent) ||
              ts.isElementAccessExpression(target.parent)) &&
            target.parent.expression === target
          )
            target = target.parent;

          const parent = target.parent;
          const assignment =
            ts.isBinaryExpression(parent) &&
            parent.left === target &&
            parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
            parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
          const update =
            (ts.isPrefixUnaryExpression(parent) ||
              ts.isPostfixUnaryExpression(parent)) &&
            [
              ts.SyntaxKind.PlusPlusToken,
              ts.SyntaxKind.MinusMinusToken,
            ].includes(parent.operator);

          if (assignment || update) {
            entry.writes++;

            if (target !== node) hazards.add("property-mutation");
          }

          if (
            !declarations.some((d) => d.name === node) &&
            (!assignment ||
              target !== node ||
              parent.operatorToken.kind !== ts.SyntaxKind.EqualsToken)
          )
            entry.reads++;

          bindings.set(symbol, entry);
        }
      }
    }

    ts.forEachChild(node, (child) => visit(child, after));
  }
  visit(block);
  function later(node) {
    if (node.end <= block.end) return;

    if (node.getStart() >= block.end) {
      visit(node, true);

      return;
    }

    ts.forEachChild(node, later);
  }
  later(enclosing.body ?? enclosing);

  const values = [...bindings.values()];

  return {
    bindings: values.slice(0, 100),
    inputs: values.filter((v) => !v.local && v.reads).map((v) => v.name),
    outputs: values
      .filter((v) => (v.local || v.writes) && v.usedAfter)
      .map((v) => v.name),
    externalWrites: values
      .filter((v) => !v.local && v.writes)
      .map((v) => v.name),
    hazards: [...hazards],
    complete: false,
    truncated: values.length > 100,
  };
}
