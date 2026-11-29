const tasks = Object.freeze({
  typecheck: ["pnpm", "typecheck"],
  test: ["pnpm", "test"],
  build: ["pnpm", "build"],
  format: ["pnpm", "exec", "prettier", "--check", "."],
});

export function createExecutionPlan(input, allowedRepositories) {
  if (!input || typeof input !== "object") throw new Error("Invalid input");
  const { repository, sha, task } = input;
  if (
    typeof repository !== "string" ||
    !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repository) ||
    !allowedRepositories.includes(repository.toLowerCase())
  ) throw new Error("Repository not allowed");
  if (typeof sha !== "string" || !/^[a-f0-9]{40}$/.test(sha))
    throw new Error("Immutable commit SHA required");
  if (typeof task !== "string" || !Object.hasOwn(tasks, task))
    throw new Error("Unsupported task");
  return {
    repository: repository.toLowerCase(),
    sha,
    task,
    argv: [...tasks[task]],
    limits: {
      timeoutSeconds: 300,
      memoryBytes: 1073741824,
      cpu: 1,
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
