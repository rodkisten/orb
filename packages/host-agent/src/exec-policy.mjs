// Shared between the MCP Worker and the VPS Host Agent.

export const RUNTIME_EXECUTABLES = Object.freeze([
  "oxlint",
  "oxfmt",

  // Shell (apenas execução de scripts locais do repositório, nunca -c)
  "bash",
  "zsh",
  "sh",
  // JavaScript / TypeScript
  "node",
  "deno",
  "bun",
  "tsc",
  "tsx",
  "eslint",
  "prettier",
  "vitest",
  "jest",
  // Python
  "python3",
  "pytest",
  "ruff",
  "mypy",
  // Rust
  "rustc",
  "rustfmt",
  // Go
  "gofmt",
]);

export const SUBCOMMAND_EXECUTABLES = Object.freeze([
  // Package Managers & Build Systems
  "npm",
  "pnpm",
  "yarn",
  "cargo",
  "go",
  "uv",
  "pip",
  // VCS (apenas leitura/diagnóstico)
  "git",
]);

export const INSPECTION_EXECUTABLES = Object.freeze([
  // Navegação e listagem
  "ls",
  "pwd",
  "tree",
  "find",
  "fd",
  // Leitura e busca
  "cat",
  "head",
  "tail",
  "bat",
  "rg",
  "grep",
  // Processamento de texto e dados estruturados
  "wc",
  "sort",
  "uniq",
  "cut",
  "tr",
  "diff",
  "jq",
  "yq",
  // Metadados, integridade e compressão (leitura)
  "stat",
  "file",
  "sha256sum",
  "md5sum",
  "realpath",
  "dirname",
  "basename",
  // Telemetria do sistema e processos
  "uname",
  "uptime",
  "df",
  "du",
  "free",
  "ps",
  "lscpu",
  "which",
  "env",
]);

export const HOST_EXECUTABLES = Object.freeze([
  ...RUNTIME_EXECUTABLES,
  ...SUBCOMMAND_EXECUTABLES,
  ...INSPECTION_EXECUTABLES,
]);

const runtimeSet = new Set(RUNTIME_EXECUTABLES);
const subcommandSet = new Set(SUBCOMMAND_EXECUTABLES);
const inspectionSet = new Set(INSPECTION_EXECUTABLES);

// ============================================================================
// 1. POLÍTICAS PARA RUNTIMES E LINTERS (Execução direta de arquivos locais)
// ============================================================================
const runtimePolicies = Object.freeze({
  // Shells: proibido -c, -s, -i. Exige exatamente 1 script local + args seguros.
  bash: {
    flags: new Set(["-e", "-u", "-x", "-o", "pipefail"]),
    maxArgs: 16,
    requireScriptFirst: true,
  },
  zsh: {
    flags: new Set(["-e", "-u", "-x", "--errexit", "--nounset"]),
    maxArgs: 16,
    requireScriptFirst: true,
  },
  sh: {
    flags: new Set(["-e", "-u", "-x"]),
    maxArgs: 16,
    requireScriptFirst: true,
  },

  // JS/TS: proibido -e, --eval, -p, --print, -c, -r, --require, --import
  node: {
    flags: new Set([
      "--check",
      "--test",
      "--no-warnings",
      "--enable-source-maps",
      "--watch",
      "--version",
    ]),
    maxArgs: 16,
    requireScriptFirst: true,
  },
  tsx: {
    flags: new Set(["--no-cache"]),
    maxArgs: 16,
    requireScriptFirst: true,
  },
  tsc: {
    flags: new Set([
      "--noEmit",
      "--pretty",
      "--listFiles",
      "--showConfig",
      "--watch",
    ]),
    maxArgs: 8,
  },
  eslint: {
    flags: new Set([
      "--quiet",
      "--max-warnings",
      "0",
      "--format",
      "json",
      "stylish",
    ]),
    maxArgs: 16,
  },
  prettier: { flags: new Set(["--check", "--list-different"]), maxArgs: 16 }, // Apenas leitura (--write bloqueado)
  vitest: {
    flags: new Set(["run", "--reporter", "json", "verbose", "--bail"]),
    maxArgs: 16,
  },
  jest: {
    flags: new Set(["--json", "--bail", "--runInBand", "--listTests"]),
    maxArgs: 16,
  },
  deno: { flags: new Set(["check", "lint", "fmt", "--check"]), maxArgs: 16 },
  bun: { flags: new Set(["test", "--bail"]), maxArgs: 16 },

  // Python: proibido -c, -m (evita -m http.server / -m pip / -m os), -i
  python3: {
    flags: new Set(["-B", "-u", "-v", "-W", "ignore", "default"]),
    maxArgs: 16,
    requireScriptFirst: true,
  },
  pytest: {
    flags: new Set([
      "-v",
      "-vv",
      "-q",
      "-x",
      "-s",
      "--tb=short",
      "--tb=line",
      "--collect-only",
      "--maxfail=1",
    ]),
    maxArgs: 16,
  },
  ruff: {
    flags: new Set([
      "check",
      "format",
      "--check",
      "--diff",
      "--output-format",
      "json",
      "concise",
    ]),
    maxArgs: 16,
  },
  mypy: {
    flags: new Set([
      "--strict",
      "--ignore-missing-imports",
      "--no-error-summary",
      "--pretty",
    ]),
    maxArgs: 16,
  },

  // Rust & Go (ferramentas isoladas)
  rustc: {
    flags: new Set(["--version", "--print", "cfg", "target-list"]),
    maxArgs: 4,
  },
  rustfmt: {
    flags: new Set(["--check", "--edition", "2021", "2024"]),
    maxArgs: 16,
  },
  gofmt: { flags: new Set(["-l", "-d", "-e"]), maxArgs: 16 }, // -w (write) bloqueado
});

// ============================================================================
// 2. POLÍTICAS PARA FERRAMENTAS BASEADAS EM SUBCOMANDOS
// ============================================================================
const subcommandPolicies = Object.freeze({
  git: {
    allowedSubcommands: new Set([
      "status",
      "diff",
      "log",
      "show",
      "branch",
      "tag",
      "rev-parse",
      "ls-files",
      "ls-tree",
      "blame",
      "grep",
      "shortlog",
      "describe",
    ]),
    flags: new Set([
      "--oneline",
      "--stat",
      "--short",
      "--porcelain",
      "--name-only",
      "--name-status",
      "--cached",
      "--staged",
      "--graph",
      "--decorate",
      "--all",
      "--abbrev-commit",
      "-n",
      "-p",
      "-u",
      "-v",
      "--no-pager",
    ]),
    maxArgs: 16,
  },
  cargo: {
    allowedSubcommands: new Set([
      "check",
      "test",
      "build",
      "clippy",
      "fmt",
      "tree",
      "metadata",
      "doc",
    ]),
    flags: new Set([
      "--release",
      "--all-targets",
      "--all-features",
      "--no-default-features",
      "--workspace",
      "--locked",
      "--offline",
      "--check",
      "--quiet",
      "--verbose",
      "--message-format=json",
      "--no-run",
      "--lib",
      "--bins",
      "--manifest-path",
    ]),
    maxArgs: 16,
  },
  go: {
    allowedSubcommands: new Set([
      "test",
      "build",
      "vet",
      "fmt",
      "list",
      "mod",
      "version",
      "env",
    ]),
    // Sub-subcomandos seguros para 'go mod'
    nestedSubcommands: new Set(["verify", "graph", "why"]),
    flags: new Set([
      "-v",
      "-race",
      "-cover",
      "-short",
      "-json",
      "-count=1",
      "-mod=readonly",
      "-n",
      "-x",
    ]),
    maxArgs: 16,
  },
  npm: {
    allowedSubcommands: new Set([
      "test",
      "run",
      "ls",
      "list",
      "outdated",
      "audit",
      "explain",
      "why",
    ]),
    flags: new Set([
      "--json",
      "--silent",
      "--if-present",
      "--workspace",
      "--workspaces",
      "--depth=0",
      "--depth=1",
    ]),
    maxArgs: 12,
  },
  pnpm: {
    allowedSubcommands: new Set([
      "test",
      "run",
      "list",
      "ls",
      "outdated",
      "audit",
      "why",
    ]),
    flags: new Set([
      "--json",
      "--silent",
      "--if-present",
      "--filter",
      "--recursive",
      "--depth",
      "0",
      "1",
    ]),
    maxArgs: 12,
  },
  yarn: {
    allowedSubcommands: new Set([
      "test",
      "run",
      "list",
      "info",
      "why",
      "audit",
    ]),
    flags: new Set(["--json", "--silent", "--depth=0", "--depth=1"]),
    maxArgs: 12,
  },
  uv: {
    allowedSubcommands: new Set(["run", "pip", "tree", "lock"]),
    nestedSubcommands: new Set(["list", "show", "check", "--check"]),
    flags: new Set([
      "--locked",
      "--offline",
      "--no-sync",
      "--quiet",
      "--verbose",
    ]),
    maxArgs: 12,
  },
  pip: {
    allowedSubcommands: new Set(["list", "show", "check", "freeze"]),
    flags: new Set([
      "--format=json",
      "--outdated",
      "--uptodate",
      "--not-required",
    ]),
    maxArgs: 6,
  },
});

// ============================================================================
// 3. POLÍTICAS PARA COMANDOS DE INSPEÇÃO (Somente leitura estrita)
// ============================================================================
const inspectionPolicies = Object.freeze({
  ls: {
    flags: new Set([
      "-a",
      "-l",
      "-h",
      "-la",
      "-al",
      "-lah",
      "-lha",
      "-1",
      "-R",
      "-t",
      "-S",
      "--all",
      "--long",
      "--human-readable",
      "--color=always",
      "--color=auto",
      "--color=never",
    ]),
    allowPositional: true,
    allowPattern: false,
    maxArgs: 6,
  },
  pwd: {
    flags: new Set(["-L", "-P"]),
    allowPositional: false,
    allowPattern: false,
    maxArgs: 2,
  },
  tree: {
    flags: new Set(["-a", "-d", "-f", "-L", "--dirsfirst", "--noreport", "-I"]),
    allowPositional: true,
    allowPattern: true, // Para -L <nivel> ou -I <glob>
    maxArgs: 6,
  },
  find: {
    // Proibido explicitamente: -exec, -execdir, -ok, -okdir, -delete, -fprint, -fls
    flags: new Set([
      "-name",
      "-iname",
      "-type",
      "-maxdepth",
      "-mindepth",
      "-not",
      "-and",
      "-or",
      "-empty",
    ]),
    allowPositional: true,
    allowPattern: true,
    maxArgs: 12,
  },
  fd: {
    // Proibido explicitamente: -x, --exec, -X, --exec-batch
    flags: new Set([
      "-H",
      "--hidden",
      "-I",
      "--no-ignore",
      "-t",
      "--type",
      "-e",
      "--extension",
      "-d",
      "--max-depth",
      "-p",
      "--full-path",
    ]),
    allowPositional: true,
    allowPattern: true,
    maxArgs: 10,
  },
  cat: {
    flags: new Set(["-n", "-b", "-s", "-A", "-E", "-T"]),
    allowPositional: true,
    allowPattern: false,
    maxArgs: 8,
  },
  bat: {
    flags: new Set(["-n", "--number", "-p", "--plain", "--style=plain"]),
    allowPositional: true,
    allowPattern: false,
    maxArgs: 8,
  },
  head: {
    flags: new Set(["-q", "-v", "-n", "-c"]),
    allowPositional: true,
    allowPattern: true,
    maxArgs: 6,
  },
  tail: {
    flags: new Set(["-q", "-v", "-n", "-c"]),
    allowPositional: true,
    allowPattern: true,
    maxArgs: 6,
  },
  rg: {
    // Proibido: --pre, -z/--search-zip (evita descompressão zip-bomb)
    flags: new Set([
      "-n",
      "-i",
      "-l",
      "-c",
      "-F",
      "-S",
      "-w",
      "-v",
      "-A",
      "-B",
      "-C",
      "--files",
      "--hidden",
      "--no-ignore",
      "--json",
      "--stats",
      "-t",
      "--type",
      "-g",
      "--glob",
    ]),
    allowPositional: true,
    allowPattern: true,
    maxArgs: 12,
  },
  grep: {
    flags: new Set([
      "-n",
      "-i",
      "-l",
      "-c",
      "-F",
      "-E",
      "-w",
      "-v",
      "-r",
      "-R",
      "-H",
      "-h",
      "-A",
      "-B",
      "-C",
    ]),
    allowPositional: true,
    allowPattern: true,
    maxArgs: 10,
  },
  wc: {
    flags: new Set(["-l", "-w", "-c", "-m", "-L"]),
    allowPositional: true,
    allowPattern: false,
    maxArgs: 8,
  },
  sort: {
    flags: new Set(["-r", "-n", "-u", "-f", "-h", "-k", "-t"]),
    allowPositional: true,
    allowPattern: true,
    maxArgs: 8,
  }, // -o bloqueado
  uniq: {
    flags: new Set(["-c", "-d", "-u", "-i"]),
    allowPositional: true,
    allowPattern: false,
    maxArgs: 4,
  },
  cut: {
    flags: new Set(["-d", "-f", "-c", "-s"]),
    allowPositional: true,
    allowPattern: true,
    maxArgs: 6,
  },
  tr: {
    flags: new Set(["-d", "-s", "-c"]),
    allowPositional: false,
    allowPattern: true,
    maxArgs: 4,
  },
  diff: {
    flags: new Set(["-u", "-q", "-w", "-b", "-B", "-i", "-r", "--color=never"]),
    allowPositional: true,
    allowPattern: false,
    maxArgs: 6,
  },
  jq: {
    // Proibido: -f/--from-file, --rawfile, --slurpfile (evita leitura arbitrária fora do escopo)
    flags: new Set([
      "-r",
      "--raw-output",
      "-c",
      "--compact-output",
      "-e",
      "--exit-status",
      "-S",
      "--sort-keys",
      "-M",
      "--monochrome-output",
      "--tab",
    ]),
    allowPositional: true,
    allowPattern: true, // Filtro jq
    maxArgs: 8,
  },
  yq: {
    flags: new Set(["-r", "-o=json", "-o=yaml", "-P", "--prettyPrint", "-e"]),
    allowPositional: true,
    allowPattern: true,
    maxArgs: 8,
  },
  stat: {
    flags: new Set(["-c", "--format", "-L"]),
    allowPositional: true,
    allowPattern: true,
    maxArgs: 6,
  },
  file: {
    flags: new Set(["-b", "-i", "--mime-type", "--mime-encoding"]),
    allowPositional: true,
    allowPattern: false,
    maxArgs: 8,
  },
  sha256sum: {
    flags: new Set(["-c", "--check"]),
    allowPositional: true,
    allowPattern: false,
    maxArgs: 8,
  },
  md5sum: {
    flags: new Set(["-c", "--check"]),
    allowPositional: true,
    allowPattern: false,
    maxArgs: 8,
  },
  realpath: {
    flags: new Set(["-e", "--relative-to"]),
    allowPositional: true,
    allowPattern: false,
    maxArgs: 4,
  },
  dirname: {
    flags: new Set([]),
    allowPositional: true,
    allowPattern: false,
    maxArgs: 2,
  },
  basename: {
    flags: new Set([]),
    allowPositional: true,
    allowPattern: false,
    maxArgs: 2,
  },
  uname: {
    flags: new Set(["-a", "-s", "-r", "-m", "-n", "-p"]),
    allowPositional: false,
    allowPattern: false,
    maxArgs: 3,
  },
  uptime: {
    flags: new Set(["-p", "-s"]),
    allowPositional: false,
    allowPattern: false,
    maxArgs: 2,
  },
  df: {
    flags: new Set(["-h", "-T", "-P"]),
    allowPositional: false,
    allowPattern: false,
    maxArgs: 3,
  },
  du: {
    flags: new Set(["-h", "-s", "-sh", "-d", "--max-depth=1", "--max-depth=2"]),
    allowPositional: true,
    allowPattern: false,
    maxArgs: 4,
  },
  free: {
    flags: new Set(["-h", "-m", "-g"]),
    allowPositional: false,
    allowPattern: false,
    maxArgs: 2,
  },
  ps: {
    flags: new Set(["-e", "-f", "-ef", "-u", "aux"]),
    allowPositional: false,
    allowPattern: false,
    maxArgs: 3,
  },
  lscpu: {
    flags: new Set(["-J", "--json"]),
    allowPositional: false,
    allowPattern: false,
    maxArgs: 2,
  },
  which: {
    flags: new Set(["-a"]),
    allowPositional: false,
    allowPattern: true,
    maxArgs: 4,
  },
  env: {
    flags: new Set([]),
    allowPositional: false,
    allowPattern: false,
    maxArgs: 0,
  }, // Apenas exibe env, nunca executa comando
});

// ============================================================================
// 4. FUNÇÕES DE VALIDAÇÃO ESTRITA
// ============================================================================

// Garante que caminhos apontem estritamente para dentro do diretório atual (checkout)
export function safePath(value) {
  if (typeof value !== "string" || value.length === 0) return false;
  if (value === "-") return false; // Bloqueia leitura/escrita via stdin/stdout implícito
  if (value.startsWith("/") || value.startsWith("~") || value.startsWith("-"))
    return false;
  if (value.includes("\\") || value.includes("://")) return false; // Bloqueia Windows paths e URIs (file://, http://)

  const parts = value.split("/");
  return parts.every((part) => part !== ".." && part !== "\0");
}

// Valida tokens genéricos (flags com '=' como --max-depth=2, números, nomes de scripts/tests)
function isSafeScalarToken(value) {
  if (/^[0-9]+$/.test(value)) return true;
  if (/^[a-zA-Z0-9_.:@/-]+$/.test(value) && !value.includes("..")) return true;
  return false;
}

// Valida padrões de busca / filtros (rg, grep, jq, find -name) sem permitir metacharacteres de shell
function isSafePattern(value) {
  if (value.length === 0 || value.length > 512) return false;
  // Um padrão ainda pode ocupar a posição de um path em ferramentas como rg.
  // Bloqueia segmentos de traversal sem proibir regexes legítimas como "a..b".
  if (value.split("/").some((part) => part === "..")) return false;
  // Bloqueia backticks e substituição de comando caso algum wrapper invoque shell por engano.
  if (value.includes("`") || value.includes("$(")) return false;
  return true;
}


// Additional development options, shared by MCP and Host Agent.
const developmentRuntimeFlags = Object.freeze({
  tsc: ["-p", "--project", "--incremental", "--diagnostics", "--extendedDiagnostics"],
  vitest: ["--coverage", "--passWithNoTests", "--run", "--silent"],
  jest: ["--coverage", "--passWithNoTests", "--verbose"],
  bun: ["--coverage", "--version"],
  python3: ["--version"],
  pytest: ["--cov", "--cov-report", "--durations", "--version"],
  ruff: ["--statistics", "--show-files", "--version"],
  mypy: ["--version"],
  eslint: ["--version", "--cache"],
  prettier: ["--version"],
});

const developmentSubcommandFlags = Object.freeze({
  cargo: [
    "-p", "--package", "--all", "--features",
    "--target", "--test", "--bin", "--example",
    "--examples", "--tests", "--benches",
    "--color", "--frozen",
  ],
  go: [
    "-coverprofile", "-covermode", "-timeout",
    "-run", "-bench", "-benchmem", "-parallel",
    "-count", "-shuffle", "-failfast",
  ],
  git: [
    "--check", "--numstat", "--summary",
    "--full-index", "--no-ext-diff",
  ],
  npm: ["--coverage", "--fix", "--mode", "--watch"],
  pnpm: ["--coverage", "--fix", "--mode", "--watch"],
  yarn: ["--coverage", "--fix", "--mode", "--watch"],
});

function hasDevelopmentFlag(executable, flag, group) {
  return (group[executable] ?? []).includes(flag);
}


const qualityInspectionPolicies = Object.freeze({
  oxlint: new Set([
    "--version",
    "--quiet",
    "--type-aware",
    "--type-check",
    "--deny-warnings",
  ]),
  oxfmt: new Set([
    "--version",
    "--check",
  ]),
});

function validateQualityInspection(executable, args) {
  const flags = qualityInspectionPolicies[executable];

  if (!flags || args.length === 0) return false;

  if (args.length === 1 && args[0] === "--version") {
    return true;
  }

  if (executable === "oxfmt" && !args.includes("--check")) {
    return false;
  }

  return args.every((arg) => {
    if (arg.startsWith("-")) return flags.has(arg);
    return safePath(arg);
  });
}

function validateDevelopmentSpecialCase(executable, args) {
  if (Object.hasOwn(qualityInspectionPolicies, executable)) {
    return validateQualityInspection(executable, args);
  }

  if (
    executable === "npm" &&
    args.length >= 4 &&
    ["--workspace", "-w"].includes(args[0]) &&
    /^@?[a-zA-Z0-9_-]+(?:[/.:-][a-zA-Z0-9_-]+)*$/.test(args[1]) &&
    !args[1].includes("..") &&
    args[2] === "run"
  ) {
    return validateSubcommand("npm", args.slice(2));
  }


  if (
    executable === "git" &&
    args.length === 2 &&
    ["stash", "worktree"].includes(args[0]) &&
    args[1] === "list"
  ) return true;

  if (
    executable === "python3" &&
    args.length === 2 &&
    args[0] === "-m" &&
    args[1] === "pytest"
  ) return true;

  if (executable === "cargo") {
    const separator = args.indexOf("--");

    if (separator > 0) {
      const base = args.slice(0, separator);
      const forwarded = args.slice(separator + 1);

      if (!validateSubcommand(executable, base)) return false;

      if (base[0] === "test") {
        return forwarded.length > 0 &&
          forwarded.every((arg) =>
            ["--nocapture", "--show-output", "--ignored",
             "--include-ignored", "--exact", "--list"].includes(arg)
          );
      }

      if (base[0] === "clippy") {
        return forwarded.length === 2 &&
          ["-D", "-W", "-A"].includes(forwarded[0]) &&
          /^[a-zA-Z0-9_:-]+$/.test(forwarded[1]);
      }
    }
  }

  return false;
}

function validateRuntime(executable, args) {
  const policy = runtimePolicies[executable];
  if (!policy || args.length > policy.maxArgs) return false;

  // Consultar a versão não abre REPL nem executa código do checkout.
  if (
    args.length === 1 &&
    args[0] === "--version" &&
    (
      policy.flags.has("--version") ||
      hasDevelopmentFlag(
        executable,
        "--version",
        developmentRuntimeFlags
      )
    )
  ) {
    return true;
  }

  let foundScript = false;

  for (const arg of args) {
    if (arg.startsWith("-")) {
      // Suporte a flags compostas com '=' apenas se a chave base estiver permitida
      const flagBase = arg.includes("=") ? arg.split("=")[0] : arg;
      if (
        !policy.flags.has(arg) &&
        !policy.flags.has(flagBase) &&
        !hasDevelopmentFlag(executable, flagBase, developmentRuntimeFlags)
      ) return false;
      if (arg.includes("=")) {
        const val = arg.slice(arg.indexOf("=") + 1);
        if (!isSafeScalarToken(val)) return false;
      }
    } else if (!foundScript) {
      // O primeiro argumento posicional em runtimes (node, python3, bash, zsh) DEVE ser um arquivo local seguro
      if (policy.requireScriptFirst) {
        if (!safePath(arg)) return false;
        foundScript = true;
      } else {
        // Linters / test runners (vitest, pytest, tsc) aceitam paths ou flags nominais como 'run'/'check'
        if (!policy.flags.has(arg) && !safePath(arg)) return false;
      }
    } else {
      // Argumentos passados para o script executado (ex: python3 scripts/build.py --env staging)
      if (!safePath(arg) && !isSafeScalarToken(arg)) return false;
    }
  }

  // Runtimes que exigem script não podem ser chamados vazios (evita abrir REPL interativo travando o worker)
  if (policy.requireScriptFirst && !foundScript) return false;

  return true;
}

// Normalize package-script shorthand without changing the execution
// boundary or granting access to administrative package operations.
const scriptShorthandManagers = new Set(["pnpm", "yarn"]);

const reservedPackageCommands = new Set([
  "add",
  "install",
  "i",
  "remove",
  "rm",
  "uninstall",
  "update",
  "upgrade",
  "up",
  "publish",
  "unpublish",
  "exec",
  "dlx",
  "create",
  "init",
  "config",
  "setup",
  "env",
  "self-update",
  "store",
  "link",
  "unlink",
  "import",
  "patch",
  "patch-commit",
  "deploy",
  "rebuild",
  "fetch",
  "prune",
  "login",
  "logout",
  "owner",
  "token",
  "pack",
  "plugin",
  "set",
  "install-test",
  "dedupe",
  "approve-builds",
  "ignored-builds",
  "audit",
  "list",
  "ls",
  "why",
  "outdated",
  "info",
  "help",
  "completion",
]);

function normalizePackageScript(executable, args) {
  if (!scriptShorthandManagers.has(executable)) return args;
  if (args.length === 0) return args;

  const [name, ...rest] = args;

  if (subcommandPolicies[executable]?.allowedSubcommands.has(name)) {
    return args;
  }

  if (reservedPackageCommands.has(name)) return args;

  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(name)) {
    return args;
  }

  return ["run", name, ...rest];
}


// Workspace selectors are parsed separately from script names.
// Keep package operations and script arguments under the existing policy.
function validatePnpmWorkspaceScript(args) {
  let index = 0;
  let selectors = 0;

  const switches = new Set([
    "-r",
    "--recursive",
    "--if-present",
    "--silent",
    "-w",
    "--workspace-root",
  ]);

  const validFilter = (value) =>
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 256 &&
    /^@?[a-zA-Z0-9_-]+(?:[/.:-][a-zA-Z0-9_-]+)*$/.test(value) &&
    !value.includes("..");

  while (index < args.length) {
    const arg = args[index];

    if (switches.has(arg)) {
      selectors++;
      index++;
      continue;
    }

    if (arg === "--filter" || arg === "-F") {
      if (!validFilter(args[index + 1])) return false;
      selectors++;
      index += 2;
      continue;
    }

    if (arg.startsWith("--filter=")) {
      if (!validFilter(arg.slice("--filter=".length))) return false;
      selectors++;
      index++;
      continue;
    }

    break;
  }

  if (selectors === 0) return false;

  const rest = args.slice(index);

  if (rest[0] === "run") rest.shift();

  const [name, ...scriptArgs] = rest;

  if (
    !name ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(name) ||
    reservedPackageCommands.has(name)
  ) {
    return false;
  }

  return validateSubcommand("pnpm", ["run", name, ...scriptArgs]);
}

function validateSubcommand(executable, args) {
  if (executable === "pnpm" && args[0]?.startsWith("-")) {
    if (validatePnpmWorkspaceScript(args)) return true;
  }

  args = normalizePackageScript(executable, args);

  const policy = subcommandPolicies[executable];
  if (!policy || args.length === 0 || args.length > policy.maxArgs)
    return false;

  // Package managers e toolchains podem expor sua versão sem escolher subcomando.
  if (args.length === 1 && args[0] === "--version") return true;

  const [subcmd, ...rawRest] = args;
  const rest =
    ["npm", "pnpm", "yarn"].includes(executable) &&
    subcmd === "run"
      ? rawRest.filter((arg) => arg !== "--")
      : rawRest;
  if (!policy.allowedSubcommands.has(subcmd)) return false;

  // Bloqueio específico para 'git': impede 'git branch -D' ou 'git tag -d' (deleção)
  if (
    executable === "git" &&
    (subcmd === "branch" || subcmd === "tag") &&
    rest.length > 0
  ) {
    const allowedReadOnly = new Set([
      "-l",
      "--list",
      "-a",
      "--all",
      "-r",
      "--remotes",
      "-v",
      "--verbose",
      "--contains",
    ]);
    if (!rest.every((r) => allowedReadOnly.has(r))) return false;
  }

  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i];

    // Sub-subcomandos (ex: 'go mod verify', 'uv pip list')
    if (
      i === 0 &&
      policy.nestedSubcommands &&
      policy.nestedSubcommands.has(arg)
    ) {
      continue;
    }

    if (arg.startsWith("-")) {
      const flagBase = arg.includes("=") ? arg.split("=")[0] : arg;
      if (
        !policy.flags.has(arg) &&
        !policy.flags.has(flagBase) &&
        !hasDevelopmentFlag(executable, flagBase, developmentSubcommandFlags)
      ) return false;
      if (arg.includes("=")) {
        const val = arg.slice(arg.indexOf("=") + 1);
        if (!isSafeScalarToken(val)) return false;
      }
    } else {
      // Argumentos posicionais: caminhos seguros, nomes de scripts npm/pnpm (ex: 'npm run lint') ou refs git
      if (!safePath(arg) && !isSafeScalarToken(arg)) return false;
    }
  }

  return true;
}

function validateInspection(executable, args) {
  const policy = inspectionPolicies[executable];
  if (!policy || args.length > policy.maxArgs) return false;

  // Processadores estruturados não podem cair em stdin implícito no Host Agent.
  // Exige ao menos filtro/formato + um arquivo local explícito.
  if ((executable === "jq" || executable === "yq") && args.length < 2)
    return false;

  return args.every((arg) => {
    if (arg.startsWith("-")) {
      const flagBase = arg.includes("=") ? arg.split("=")[0] : arg;
      if (!policy.flags.has(arg) && !policy.flags.has(flagBase)) return false;
      if (arg.includes("=")) {
        const val = arg.slice(arg.indexOf("=") + 1);
        return isSafeScalarToken(val);
      }
      return true;
    }

    if (!policy.allowPositional && !policy.allowPattern) return false;
    if (policy.allowPositional && safePath(arg)) return true;
    if (
      policy.allowPattern &&
      !arg.startsWith("/") &&
      !arg.startsWith("~") &&
      !arg.split("/").includes("..") &&
      isSafePattern(arg)
    )
      return true;

    return false;
  });
}

export function validateHostExecArgv(argv) {
  if (!Array.isArray(argv) || argv.length === 0 || argv.length > 64) {
    return false;
  }

  // Sanitização global contra bytes nulos, caracteres de controle ASCII e payloads gigantes
  const encoder = new TextEncoder();
  for (const a of argv) {
    if (typeof a !== "string" || a.length === 0) return false;
    if (encoder.encode(a).length > 2048) return false;
    if (/[\x00-\x1f\x7f]/.test(a)) return false;
  }

  const [executable, ...args] = argv;

  // Garante que o executável seja apenas o nome base (nunca './malicious.sh' ou '/bin/rm')
  if (executable.includes("/") || executable.includes("\\")) return false;

  if (
    ["node", "cargo"].includes(executable) &&
    args.length === 1 &&
    args[0] === "--version"
  )
    return true;

  if (validateDevelopmentSpecialCase(executable, args)) {
    return true;
  }

  if (runtimeSet.has(executable)) {
    return validateRuntime(executable, args);
  }

  if (subcommandSet.has(executable)) {
    return validateSubcommand(executable, args);
  }

  if (inspectionSet.has(executable)) {
    return validateInspection(executable, args);
  }

  return false;
}
