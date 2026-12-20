import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve, relative, isAbsolute } from "node:path";

const engines = ["oxlint", "biome", "eslint", "oxfmt", "prettier"];
const configs = {
  oxlint: [".oxlintrc.json", ".oxlintrc.jsonc", "oxlint.config.ts"],
  biome: ["biome.json", "biome.jsonc"],
  eslint: [
    "eslint.config.js",
    "eslint.config.mjs",
    "eslint.config.cjs",
    "eslint.config.ts",
    ".eslintrc.json",
    ".eslintrc.js",
  ],
  oxfmt: [".oxfmtrc.json", ".oxfmtrc.jsonc"],
  prettier: [
    ".prettierrc",
    ".prettierrc.json",
    ".prettierrc.yaml",
    "prettier.config.js",
    "prettier.config.mjs",
  ],
};

// Resolve declared tools without downloads or global executable fallback.
function workspaceDirectories(root, file) {
  const target = resolve(root, file);
  const rel = relative(root, target);
  if (!rel || rel === ".." || rel.startsWith("../") || isAbsolute(rel))
    throw new Error("Invalid workspace path");
  const dirs = [];
  for (let dir = dirname(target); ; dir = dirname(dir)) {
    dirs.push(dir);
    if (dir === root) return dirs;
  }
}

function workspaceManifest(dir) {
  const path = join(dir, "package.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}

function workspaceDeclarations(dir, configOnly) {
  const manifest = workspaceManifest(dir);
  const deps = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.optionalDependencies,
  };
  return engines.flatMap((engine) => {
    const dependency = engine === "biome" ? "@biomejs/biome" : engine;
    const configured = configs[engine].some((name) =>
      existsSync(join(dir, name)),
    );
    if (!configured && (configOnly || !Object.hasOwn(deps, dependency)))
      return [];
    return [{ engine, cwd: dir, configured }];
  });
}

/**
 * Resolve Oxc binaries supplied by the installed Code Standards package.
 * Never depend on pnpm's internal directory layout or global executables.
 */
export function resolveCodeStandardsBinary(cwd, engine) {
  if (!["oxfmt", "oxlint", "oxlint-tsgolint"].includes(engine)) return null;

  const localRequire = createRequire(join(cwd, "package.json"));
  try {
    const provider = localRequire.resolve(
      "@rodkisten/code-standards/package.json",
    );
    const providerRequire = createRequire(provider);
    const manifestPath = providerRequire.resolve(engine + "/package.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const binName = engine === "oxlint-tsgolint" ? "tsgolint" : engine;
    const entry =
      typeof manifest.bin === "string" ? manifest.bin : manifest.bin?.[binName];

    if (typeof entry !== "string") return null;

    const binary = resolve(dirname(manifestPath), entry);
    const rel = relative(dirname(manifestPath), binary);
    if (!rel || isAbsolute(rel) || rel === ".." || rel.startsWith("../"))
      throw new Error("Invalid Code Standards binary entry");

    return existsSync(binary) ? binary : null;
  } catch (error) {
    if (
      error.code === "MODULE_NOT_FOUND" ||
      error.code === "ERR_PACKAGE_PATH_NOT_EXPORTED"
    )
      return null;
    throw error;
  }
}

function installedTool(declaration, dirs) {
  const { engine, cwd } = declaration;
  const binary = dirs
    .slice(dirs.indexOf(cwd))
    .map((dir) => join(dir, "node_modules", ".bin", engine))
    .find(existsSync);
  const executable = binary ?? resolveCodeStandardsBinary(cwd, engine);
  return executable ? { engine, binary: executable, cwd } : null;
}

function selectTool(declarations, dirs, names) {
  const candidates = declarations
    .filter((item) => names.includes(item.engine))
    .sort(
      (a, b) =>
        Number(b.configured) - Number(a.configured) ||
        dirs.indexOf(a.cwd) - dirs.indexOf(b.cwd) ||
        names.indexOf(a.engine) - names.indexOf(b.engine),
    );

  const selected = candidates[0];
  if (!selected) return null;

  const tool = installedTool(selected, dirs);
  if (!tool) throw new Error("Configured tool unavailable: " + selected.engine);

  return tool;
}

export function resolveAutofixTools(root, file, { configOnly = false } = {}) {
  root = resolve(root);
  const dirs = workspaceDirectories(root, file);
  const declarations = dirs.flatMap((dir) =>
    workspaceDeclarations(dir, configOnly),
  );
  const available = {};
  for (const declaration of declarations) {
    if (available[declaration.engine]) continue;
    const tool = installedTool(declaration, dirs);
    if (tool) available[declaration.engine] = tool;
  }
  return {
    lint: selectTool(declarations, dirs, ["oxlint", "biome", "eslint"]),
    format: selectTool(declarations, dirs, ["oxfmt", "biome", "prettier"]),
    available,
  };
}
