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
export function isSafeScalarToken(value) {
  if (/^[0-9]+$/.test(value)) return true;
  if (/^[a-zA-Z0-9_.:@/-]+$/.test(value) && !value.includes("..")) return true;
  return false;
}

// Valida padrões de busca / filtros (rg, grep, jq, find -name) sem permitir metacharacteres de shell
export function isSafePattern(value) {
  if (value.length === 0 || value.length > 512) return false;
  // Um padrão ainda pode ocupar a posição de um path em ferramentas como rg.
  // Bloqueia segmentos de traversal sem proibir regexes legítimas como "a..b".
  if (value.split("/").some((part) => part === "..")) return false;
  // Bloqueia backticks e substituição de comando caso algum wrapper invoque shell por engano.
  if (value.includes("`") || value.includes("$(")) return false;
  return true;
}

// Additional development options, shared by MCP and Host Agent.
