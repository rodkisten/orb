export const runtimePolicies = Object.freeze({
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
    maxArgs: 63,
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
    maxArgs: 63,
  },
  prettier: { flags: new Set(["--check", "--list-different"]), maxArgs: 63 }, // Development formatting
  vitest: {
    flags: new Set(["run", "--reporter", "json", "verbose", "--bail"]),
    maxArgs: 63,
  },
  jest: {
    flags: new Set(["--json", "--bail", "--runInBand", "--listTests"]),
    maxArgs: 63,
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
    maxArgs: 63,
  },
  mypy: {
    flags: new Set([
      "--strict",
      "--ignore-missing-imports",
      "--no-error-summary",
      "--pretty",
    ]),
    maxArgs: 63,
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
