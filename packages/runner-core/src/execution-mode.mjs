const fastTasks = new Set([
  // Typecheck & Linting
  "typecheck",
  "npm-typecheck",
  "affected-typecheck",
  "oxlint",
  "oxlint-type-aware",
  "oxlint-type-check",
  "code-standards",
  "rust-check",
  "rust-clippy",
  "python-check",
  "ruff",
  "mypy",
  "pyright",

  // Formatação (Check)
  "format",
  "npm-format",
  "oxfmt-check",
  "format-diff",
  "format-diff-oxfmt",
  "format-diff-prettier",
  "rust-format",
  "rustfmt",
  "python-format",

  // Inspeção, Git Read-Only & Busca
  "git-status",
  "git-head",
  "git-log",
  "git-diff",
  "search",
  "find-files",
  "rg",
  "fd",
  "grep",
  "egrep",
  "fgrep",
  "find",
  "awk",
  "gawk",
  "sed",
  "jq",
  "yq",
  "xq",
  "cat",
  "bat",
  "head",
  "tail",
  "wc",
  "diff",
  "tree",
  "stat",
  "file",
  "du",
  "df",
  "sha256sum",
  "md5sum",
  "docker-ps",
]);

// Subcomandos seguros para rodar no modo 'fast' quando invocados via binário direto
const fastDirectSubcommands = Object.freeze({
  git: new Set([
    "status",
    "log",
    "diff",
    "show",
    "rev-parse",
    "branch",
    "tag",
    "ls-files",
    "blame",
    "grep",
  ]),
  cargo: new Set(["check", "clippy", "metadata", "tree", "verify-project"]),
  docker: new Set([
    "ps",
    "images",
    "inspect",
    "logs",
    "stats",
    "version",
    "info",
  ]),
});

function isEligibleForFastMode(plan) {
  if (!plan || typeof plan.task !== "string") return false;

  // 1. Verifica se a task está na lista explícita de fastTasks
  if (fastTasks.has(plan.task)) {
    // Bloqueia flags de escrita/mutação caso o usuário passe --fix ou --write no modo fast
    const hasMutatingFlag =
      Array.isArray(plan.argv) &&
      plan.argv.some(
        (arg) =>
          arg === "--fix" || arg === "--write" || arg === "-w" || arg === "-i",
      );
    return !hasMutatingFlag;
  }

  // 2. Se for um binário direto com subcomandos (ex: task: 'git', args: ['log']), libera apenas subcomandos read-only
  if (
    Object.hasOwn(fastDirectSubcommands, plan.task) &&
    Array.isArray(plan.argv) &&
    plan.argv.length > 1
  ) {
    const subcommand = plan.argv[1];
    return fastDirectSubcommands[plan.task].has(subcommand);
  }

  return false;
}

// Trust must be established by the server for the exact immutable revision.
export function selectExecutionMode(
  plan,
  {
    requestedMode = "isolated",
    trustedRevision = false,
    persistentAvailable = false,
  } = {},
) {
  if (!["fast", "isolated", "clean"].includes(requestedMode))
    throw new Error("Unsupported execution mode");
  if (requestedMode === "clean") return "clean";

  // Arbitrary developer commands must never run on the persistent host.
  if (["dev-exec", "dev-exec-patch"].includes(plan?.task))
    return "isolated";

  if (
    requestedMode === "fast" &&
    trustedRevision === true &&
    persistentAvailable === true &&
    isEligibleForFastMode(plan)
  ) {
    return "fast";
  }
  return "isolated";
}
