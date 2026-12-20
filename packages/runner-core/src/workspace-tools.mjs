import { resolveAutofixTools } from "./autofix-tools.mjs";

// Preserve the legacy configuration-only resolver contract.
export function resolveWorkspaceTools(file, root = process.cwd()) {
  let result;
  try {
    result = resolveAutofixTools(root, file, { configOnly: true });
  } catch (error) {
    if (error.message === "Invalid workspace path")
      throw new Error("Tool resolution outside workspace");
    throw error;
  }
  const adapt = (tool) =>
    tool ? { name: tool.engine, binary: tool.binary, cwd: tool.cwd } : null;
  return {
    lint: adapt(result.lint),
    format: adapt(result.format),
  };
}
