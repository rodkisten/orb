/** Apply reviewed source-range edits without reprinting the AST. */
export function applySourceEdits(source, edits) {
  const ordered = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
  let cursor = 0;
  let result = "";
  let previous;
  for (const edit of ordered) {
    const { start, end, expected, replacement } = edit;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < cursor ||
      end < start ||
      end > source.length ||
      (previous && previous.start === start) ||
      typeof expected !== "string" ||
      typeof replacement !== "string"
    ) {
      throw new Error("Invalid or overlapping source edit");
    }
    if (source.slice(start, end) !== expected)
      throw new Error("Stale source edit");
    result += source.slice(cursor, start) + replacement;
    cursor = end;
    previous = edit;
  }
  return result + source.slice(cursor);
}

/** Construct an edit from an AST node, excluding leading trivia. */
export function nodeEdit(node, sourceFile, replacement) {
  const start = node.getStart(sourceFile);
  const end = node.getEnd();
  return {
    start,
    end,
    expected: sourceFile.text.slice(start, end),
    replacement,
  };
}

/** Preview only: reject syntax regressions and leave disk writes to the caller. */
export function previewSourceEdits(ts, sourceFile, edits) {
  const source = applySourceEdits(sourceFile.text, edits);
  const parsed = ts.createSourceFile(
    sourceFile.fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    sourceFile.scriptKind,
  );
  if (sourceFile.parseDiagnostics.length || parsed.parseDiagnostics.length) {
    throw new Error("Cannot preview edits with syntax diagnostics");
  }
  return {
    changed: source !== sourceFile.text,
    source,
    edits,
    safeToWrite: false,
  };
}
