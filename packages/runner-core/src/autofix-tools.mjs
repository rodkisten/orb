import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve, relative, isAbsolute } from "node:path";

const engines = ["oxlint", "biome", "eslint", "oxfmt", "prettier"];
const configs = {
  oxlint: [".oxlintrc.json", "oxlint.config.ts"],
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

// Resolve only installed binaries, never npx downloads or arbitrary commands.
export function resolveAutofixTools(root, file) {
  root = resolve(root);
  const target = resolve(root, file);
  const rel = relative(root, target);
  if (!rel || rel === ".." || rel.startsWith("../") || isAbsolute(rel))
    throw new Error("Invalid workspace path");
  const found = {};
  for (let dir = dirname(target); ; dir = dirname(dir)) {
    const manifestPath = join(dir, "package.json");
    const manifest = existsSync(manifestPath)
      ? JSON.parse(readFileSync(manifestPath, "utf8"))
      : {};
    const deps = {
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.optionalDependencies,
    };
    for (const engine of engines) {
      if (found[engine]) continue;
      const dependency = engine === "biome" ? "@biomejs/biome" : engine;
      if (
        !Object.hasOwn(deps, dependency) &&
        !configs[engine].some((name) => existsSync(join(dir, name)))
      )
        continue;
      for (let binDir = dir; ; binDir = dirname(binDir)) {
        const binary = join(binDir, "node_modules", ".bin", engine);
        if (existsSync(binary)) {
          found[engine] = { engine, binary, cwd: dir };
          break;
        }
        if (binDir === root) break;
      }
    }
    if (dir === root) break;
  }
  const nearest = (names) =>
    names
      .map((name) => found[name])
      .filter(Boolean)
      .sort((a, b) => b.cwd.length - a.cwd.length)[0] ?? null;
  return {
    lint: nearest(["oxlint", "biome", "eslint"]),
    format: nearest(["oxfmt", "biome", "prettier"]),
    available: found,
  };
}
