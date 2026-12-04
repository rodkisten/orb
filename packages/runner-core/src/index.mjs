const pnpmOffline = "--config.verify-deps-before-run=false";

const tasks = Object.freeze({
  "git-status": ["git", "status", "--short", "--branch"],
  "git-head": ["git", "rev-parse", "HEAD"],
  "git-log": ["git", "log", "-1", "--oneline", "--decorate=short"],
  "git-diff": ["git", "diff", "--stat"],
  "format-diff": ["node", "/opt/orb-tools/format-diff.mjs"],
  "rust-check": ["cargo", "check", "--locked", "--offline"],
  "rust-test": ["cargo", "test", "--locked", "--offline"],
  "rust-build": ["cargo", "build", "--locked", "--offline"],
  "rust-format": ["cargo", "fmt", "--all", "--", "--check"],
  "python-test": ["python", "-m", "pytest", "-p", "no:cacheprovider"],
  "python-check": ["python", "-m", "ruff", "check", "."],
  "python-format": ["python", "-m", "ruff", "format", "--check", "."],
  "npm-test": ["npm", "test"],
  "npm-build": ["npm", "run", "build"],
  "npm-typecheck": ["npm", "run", "typecheck"],
  "npm-format": ["npm", "exec", "--offline", "--", "prettier", "--check", "."],
  "affected-typecheck": [
    "node",
    "/opt/orb-tools/affected-check.mjs",
    "typecheck",
  ],
  "affected-test": ["node", "/opt/orb-tools/affected-check.mjs", "test"],
  typecheck: [
    "pnpm",
    pnpmOffline,
    "-r",
    "--workspace-concurrency=1",
    "--if-present",
    "typecheck",
  ],
  test: ["pnpm", pnpmOffline, "test"],
  build: [
    "pnpm",
    pnpmOffline,
    "-r",
    "--workspace-concurrency=1",
    "--if-present",
    "build",
  ],
  format: ["pnpm", pnpmOffline, "exec", "prettier", "--check", "."],
});

export function createExecutionPlan(input, allowedRepositories) {
  if (!input || typeof input !== "object") throw new Error("Invalid input");
  const { repository, sha, task } = input;
  if (
    typeof repository !== "string" ||
    !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repository) ||
    !allowedRepositories.includes(repository.toLowerCase())
  )
    throw new Error("Repository not allowed");
  if (typeof sha !== "string" || !/^[a-f0-9]{40}$/.test(sha))
    throw new Error("Immutable commit SHA required");
  if (typeof task !== "string" || !Object.hasOwn(tasks, task))
    throw new Error("Unsupported task");
  const isCompilerTask = [
    "typecheck",
    "npm-typecheck",
    "affected-typecheck",
    "affected-test",
    "test",
    "npm-test",
    "build",
    "npm-build",
  ].includes(task);
  return {
    repository: repository.toLowerCase(),
    sha,
    task,
    argv: [...tasks[task]],
    limits: {
      timeoutSeconds: isCompilerTask ? 600 : 300,
      memoryBytes: isCompilerTask ? 4 * 1073741824 : 1073741824,
      cpu: isCompilerTask ? 2 : 1,
      ...(isCompilerTask ? { nodeHeapMiB: 3072 } : {}),
      pids: 128,
      outputBytes: 1048576,
    },
    isolation: {
      network: "none",
      rootFilesystem: "readonly",
      user: "10001:10001",
      capabilities: "none",
    },
  };
}
