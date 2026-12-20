import type { CommitBatchInput } from "./commit-batch-schema";

/** Translate only ordinary UTF-8 text patches. Reject unsupported Git metadata. */
export function sessionDeliveryFiles(patch: string): CommitBatchInput["files"] {
  if (
    !patch ||
    patch.includes("\0") ||
    patch.includes("\r") ||
    new TextEncoder().encode(patch).length > 262144
  )
    throw new Error("Unsupported delivery patch");
  const sections = patch.split(/(?=^diff --git )/m);
  const files: CommitBatchInput["files"] = [];
  for (const section of sections) {
    const lines = section.split("\n");
    const header = /^diff --git a\/([A-Za-z0-9_./@+-]+) b\/\1$/.exec(
      lines.shift() ?? "",
    );
    if (!header) throw new Error("Unsupported path or rename");
    const path = header[1]!;
    if (
      path
        .split("/")
        .some(
          (p) =>
            !p ||
            p === "." ||
            p === ".." ||
            [".git", "node_modules", ".venv", ".orb-trusted-format"].includes(
              p.toLowerCase(),
            ),
        )
    )
      throw new Error("Reserved delivery path");
    let kind = "edit";
    if (lines[0] === "new file mode 100644") {
      kind = "create";
      lines.shift();
    } else if (lines[0] === "deleted file mode 100644") {
      kind = "delete";
      lines.shift();
    }
    const index = lines.shift() ?? "";
    if (
      !/^index [a-f0-9]{40}\.\.[a-f0-9]{40}(?: 100644)?$/.test(index) ||
      (kind === "edit" && !index.endsWith(" 100644"))
    )
      throw new Error("Unsupported file mode or metadata");
    if (kind !== "edit" && lines.length === 1 && lines[0] === "") {
      files.push(
        kind === "create" ? { path, content: "" } : { path, delete: true },
      );
      continue;
    }
    if (
      lines.shift() !==
        (kind === "create" ? "--- /dev/null" : "--- a/" + path) ||
      lines.shift() !== (kind === "delete" ? "+++ /dev/null" : "+++ b/" + path)
    )
      throw new Error("Unsupported patch headers");
    if (lines.pop() !== "") throw new Error("Incomplete patch");
    if (kind === "edit") {
      if (
        !lines[0]?.startsWith("@@ ") ||
        lines.some((line) => !/^(?:@@ |[ +\-])/.test(line))
      )
        throw new Error("Unsupported text hunk");
      files.push({ path, patch: lines.join("\n") + "\n" });
    } else {
      const hunk = (
        kind === "create"
          ? /^@@ -0,0 \+1(?:,(\d+))? @@$/
          : /^@@ -1(?:,(\d+))? \+0,0 @@$/
      ).exec(lines.shift() ?? "");
      const marker = kind === "create" ? "+" : "-";
      if (
        !hunk ||
        Number(hunk[1] ?? 1) !== lines.length ||
        lines.some((line) => !line.startsWith(marker))
      )
        throw new Error("Unsupported creation or deletion hunk");
      files.push(
        kind === "create"
          ? {
              path,
              content: lines.map((line) => line.slice(1)).join("\n") + "\n",
            }
          : { path, delete: true },
      );
    }
  }
  if (
    files.length > 50 ||
    new Set(files.map((f) => f.path)).size !== files.length
  )
    throw new Error("Delivery file budget or duplicate path");
  return files;
}
