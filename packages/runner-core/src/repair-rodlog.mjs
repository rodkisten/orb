import { resolve, relative, isAbsolute } from "node:path";
import { existsSync } from "node:fs";

/** Enrich a single workspace without replacing its authoritative typecheck. */
export function collectRodlog(root, workspace, execute) {
  const config = resolve(root, workspace, "tsconfig.json");
  const rel = relative(root, config);

  if (rel.startsWith("../") || isAbsolute(rel) || !existsSync(config))
    return { workspace, status: "unsupported", diagnostics: [] };

  const step = execute("rodlog", ["tsc", "--transport=jsonl", "-p", config]);

  try {
    if (step.error || ![0, 1, 2].includes(step.exitCode))
      throw new Error(step.error ?? "Unexpected exit code");

    const diagnostics = step.stdout
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line) => {
        const item = JSON.parse(line);

        if (item.tool !== "typescript" || typeof item.message !== "string")
          throw new Error("Invalid Rodlog diagnostic");

        return {
          engine: "typescript",
          provider: "rodlog",
          rule: String(item.code ?? "unknown"),
          file: item.file
            ? relative(root, resolve(root, workspace, item.file))
            : null,
          line: item.line ?? null,
          column: item.column ?? null,
          severity: item.level,
          message: item.message,
          status: "pending",
          evidence: item,
        };
      });

    if (step.exitCode !== 0 && !diagnostics.length)
      throw new Error("Rodlog failed without diagnostics");

    return {
      workspace,
      status: "captured",
      diagnostics,
      durationMs: step.durationMs,
      exitCode: step.exitCode,
    };
  } catch (error) {
    return {
      workspace,
      status: "unavailable",
      diagnostics: [],
      error: String(error),
      durationMs: step.durationMs,
    };
  }
}
