import { dirname, resolve, relative, isAbsolute } from "node:path";
import { existsSync } from "node:fs";

const configs = {
  biome: ["biome.json", "biome.jsonc"],
  oxlint: [".oxlintrc.json", ".oxlintrc.jsonc"],
  eslint: [
    "eslint.config.js",
    "eslint.config.mjs",
    "eslint.config.cjs",
    "eslint.config.ts",
    "eslint.config.mts",
    "eslint.config.cts",
    ".eslintrc",
    ".eslintrc.json",
    ".eslintrc.js",
    ".eslintrc.cjs",
    ".eslintrc.yml",
    ".eslintrc.yaml",
  ],
  prettier: [
    ".prettierrc",
    ".prettierrc.json",
    ".prettierrc.yaml",
    ".prettierrc.yml",
    ".prettierrc.js",
    ".prettierrc.cjs",
    ".prettierrc.mjs",
    "prettier.config.js",
    "prettier.config.mjs",
    "prettier.config.cjs",
  ],
  oxfmt: [".oxfmtrc.json", ".oxfmtrc.jsonc"],
};

export function resolveWorkspaceTools(file, root = process.cwd()) {
  root = resolve(root);
  const target = resolve(root, file);
  const rel = relative(root, target);
  if (isAbsolute(rel) || rel === ".." || rel.startsWith("../"))
    throw new Error("Tool resolution outside workspace");
  const dirs = [];
  for (let dir = dirname(target); ; dir = dirname(dir)) {
    dirs.push(dir);
    if (dir === root) break;
  }
  function find(names) {
    for (const dir of dirs) {
      for (const name of names) {
        if (!configs[name].some((config) => existsSync(resolve(dir, config))))
          continue;
        const binary =
          dirs
            .slice(dirs.indexOf(dir))
            .map((base) => resolve(base, "node_modules/.bin", name))
            .find(existsSync) ??
          dirs
            .map((base) => resolve(base, "node_modules/.bin", name))
            .find(existsSync);
        if (!binary) throw new Error("Configured tool unavailable: " + name);
        return { name, binary, cwd: dir };
      }
    }
    return null;
  }
  return {
    lint: find(["oxlint", "biome", "eslint"]),
    format: find(["oxfmt", "biome", "prettier"]),
  };
}
