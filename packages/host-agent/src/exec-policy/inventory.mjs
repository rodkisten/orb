import { DEVELOPMENT_TOOLS } from "./development-tools.mjs";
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
  ...new Set([
    ...RUNTIME_EXECUTABLES,
    ...SUBCOMMAND_EXECUTABLES,
    ...INSPECTION_EXECUTABLES,
    ...DEVELOPMENT_TOOLS,
  ]),
]);
