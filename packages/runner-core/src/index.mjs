import { repositoryInScope } from "./repository-policy.mjs";

// Fixed presets retain their original command contract.
const fixedTasks = new Set(["test", "typecheck", "build", "format"]);

const pnpmOffline = "--config.verify-deps-before-run=false";

const tasks = Object.freeze({
  // OXC / Linting / Formatting JS & TS
  "oxfmt-check": ["node", "/opt/orb-tools/oxc-check.mjs", "oxfmt-check"],
  oxlint: ["node", "/opt/orb-tools/oxc-check.mjs", "oxlint"],
  "oxlint-type-aware": [
    "node",
    "/opt/orb-tools/oxc-check.mjs",
    "oxlint-type-aware",
  ],
  "oxlint-type-check": [
    "node",
    "/opt/orb-tools/oxc-check.mjs",
    "oxlint-type-check",
  ],
  "code-standards": ["node", "/opt/orb-tools/oxc-check.mjs", "code-standards"],
  "format-diff": ["node", "/opt/orb-tools/format-diff.mjs"],
  "format-diff-oxfmt": ["node", "/opt/orb-tools/format-diff.mjs", "oxfmt"],
  "format-diff-prettier": [
    "node",
    "/opt/orb-tools/format-diff.mjs",
    "prettier",
  ],

  // Git
  "git-status": ["git", "status", "--short", "--branch"],
  "git-head": ["git", "rev-parse", "HEAD"],
  "git-log": ["git", "log", "-1", "--oneline", "--decorate=short"],
  "git-diff": ["git", "diff", "--stat"],

  // Rust
  "rust-check": ["cargo", "check", "--locked", "--offline"],
  "rust-test": ["cargo", "test", "--locked", "--offline"],
  "rust-build": ["cargo", "build", "--locked", "--offline"],
  "rust-format": ["cargo", "fmt", "--all", "--", "--check"],
  "rust-clippy": ["cargo", "clippy", "--locked", "--offline", "--all-targets"],

  // Python
  "python-test": ["python", "-m", "pytest", "-p", "no:cacheprovider"],
  "python-check": ["python", "-m", "ruff", "check", "."],
  "python-format": ["python", "-m", "ruff", "format", "--check", "."],

  // Node / NPM / PNPM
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

  // Docker & Busca rápida (presets úteis que aceitam args extras)
  "docker-ps": [
    "docker",
    "ps",
    "--format",
    "table {{.ID}}\t{{.Image}}\t{{.Status}}\t{{.Names}}",
  ],
  "docker-compose": ["docker", "compose"],
  search: ["rg", "--smart-case", "--hidden", "--glob", "!.git"],
  "find-files": ["fd", "--hidden", "--exclude", ".git"],
});

// Todos os binários permitidos diretamente com quaisquer subcomandos e flags
const directBinaries = new Set([
  // Controle de versão e GitHub
  "git",
  "gh",

  // Containers e Orquestração
  "docker",
  "docker-compose",
  "podman",
  "kubectl",
  "helm",

  // Ecossistema Node / JS / TS
  "node",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "bun",
  "deno",
  "tsx",

  // Ecossistema Python
  "python",
  "python3",
  "pip",
  "pip3",
  "uv",
  "poetry",
  "pytest",
  "ruff",
  "mypy",
  "pyright",

  // Ecossistema Rust, Go, C/C++ e Build Systems
  "cargo",
  "rustc",
  "rustfmt",
  "go",
  "gofmt",
  "make",
  "cmake",
  "ninja",
  "gcc",
  "g++",
  "clang",

  // Busca, Navegação e Processamento de Texto/Dados
  "rg", // ripgrep
  "fd", // fd-find
  "fzf",
  "grep",
  "egrep",
  "fgrep",
  "find",
  "xargs",
  "awk",
  "gawk",
  "sed",
  "jq", // JSON processor
  "yq", // YAML processor
  "xq", // XML processor
  "cut",
  "sort",
  "uniq",
  "tr",
  "wc",
  "head",
  "tail",
  "cat",
  "bat",
  "less",
  "diff",
  "patch",
  "tree",

  // Compressão e Arquivos
  "tar",
  "zip",
  "unzip",
  "gzip",
  "gunzip",
  "zstd",
  "cp",
  "mv",
  "rm",
  "mkdir",
  "touch",
  "chmod",
  "ln",
  "stat",
  "file",
  "du",
  "df",
  "sha256sum",
  "md5sum",

  // Bancos de Dados (CLIs) e Rede/Debug
  "sqlite3",
  "psql",
  "mysql",
  "redis-cli",
  "curl",
  "wget",
  "env",
  "printenv",
  "which",
  "echo",
  "printf",
  "date",
  "base64",
  "openssl",
]);

// Tasks que exigem mais RAM (4GB), CPU (2 cores) e timeout maior (10 min)
const heavyTasks = new Set([
  "oxlint-type-aware",
  "oxlint-type-check",
  "code-standards",
  "typecheck",
  "npm-typecheck",
  "affected-typecheck",
  "affected-test",
  "test",
  "npm-test",
  "build",
  "npm-build",
  "rust-check",
  "rust-test",
  "rust-build",
  "rust-clippy",
  "cargo",
  "rustc",
  "docker",
  "docker-compose",
  "podman",
  "go",
  "cmake",
  "make",
  "gcc",
  "g++",
  "clang",
  "bun",
  "deno",
]);

export function createExecutionPlan(input, allowedRepositories) {
  if (!input || typeof input !== "object") throw new Error("Invalid input");
  const { repository, sha, task, args = [] } = input;

  if (!repositoryInScope(repository, allowedRepositories))
    throw new Error("Repository outside configured owner scope or invalid");
  if (typeof sha !== "string" || !/^[a-f0-9]{40}$/.test(sha))
    throw new Error("Immutable commit SHA required");

  const isDeveloperExecution =
    task === "dev-exec" || task === "dev-exec-patch";
  const isDirectBinary = directBinaries.has(task);
  const isMappedTask = Object.hasOwn(tasks, task);

  if (
    typeof task !== "string" ||
    (!isDirectBinary && !isMappedTask && !isDeveloperExecution)
  ) {
    throw new Error("Unsupported task");
  }

  if (
    !Array.isArray(args) ||
    args.length > 64 ||
    args.some((a) => typeof a !== "string" || a.includes("\0")) ||
    new TextEncoder().encode(JSON.stringify(args)).length > 6000
  ) {
    throw new Error("Invalid CLI arguments");
  }

  if (fixedTasks.has(task) && args.length > 0) {
    throw new Error("Invalid CLI arguments");
  }

  if (
    isDeveloperExecution &&
    (args.length === 0 ||
      args[0].trim().length === 0 ||
      args[0].startsWith("-"))
  ) {
    throw new Error("Developer execution requires an executable");
  }

  const baseArgv = isDeveloperExecution
    ? []
    : isDirectBinary
      ? [task]
      : [...tasks[task]];

  const argv = [...baseArgv, ...args];

  const isCompilerTask = isDeveloperExecution || heavyTasks.has(task);

  return {
    repository: repository.toLowerCase(),
    sha,
    task,
    argv,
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
