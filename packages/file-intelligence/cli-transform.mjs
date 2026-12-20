import { nodeEdit, previewSourceEdits } from "./cli-edits.mjs";

/** Preview an explicit, narrowly scoped replacement of argv slice expressions.
 * The caller must review binding identity and mutation semantics before applying.
 */
export function previewArgvExtraction(ts, sourceFile) {
  const matches = [];
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      node.getText(sourceFile) === "process.argv.slice(2)"
    )
      matches.push(node);
    ts.forEachChild(node, visit);
  }
  visit(sourceFile);
  // Restrict the initial rule to a single top-level const declaration.
  // Renaming or sharing a mutable array across call sites is not equivalent.
  const edits = [];
  for (const node of matches) {
    const declaration = node.parent;
    if (
      !ts.isVariableDeclaration(declaration) ||
      declaration.initializer !== node ||
      !ts.isIdentifier(declaration.name)
    )
      continue;
    const list = declaration.parent;
    if (
      !(list.flags & ts.NodeFlags.Const) ||
      list.declarations.length !== 1 ||
      !ts.isVariableStatement(list.parent) ||
      list.parent.parent !== sourceFile
    )
      continue;
    // Explicitly preserve allocation and evaluation order. This is a preview
    // of an equivalent expression, not a shared mutable argv cache.
    edits.push(nodeEdit(node, sourceFile, "process.argv.slice(2, undefined)"));
  }
  return {
    ...previewSourceEdits(ts, sourceFile, edits),
    rule: "argv-explicit-end",
    warnings: [
      "Review global process binding and slice implementation before applying.",
    ],
  };
}
