import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';

const engines = ['oxlint', 'biome', 'eslint', 'oxfmt', 'prettier'];
const configs = {
  oxlint: ['.oxlintrc.json', '.oxlintrc.jsonc', 'oxlint.config.ts'],
  biome: ['biome.json', 'biome.jsonc'],
  eslint: [
    'eslint.config.js',
    'eslint.config.mjs',
    'eslint.config.cjs',
    'eslint.config.ts',
    '.eslintrc.json',
    '.eslintrc.js',
  ],
  oxfmt: ['.oxfmtrc.json', '.oxfmtrc.jsonc'],
  prettier: [
    '.prettierrc',
    '.prettierrc.json',
    '.prettierrc.yaml',
    'prettier.config.js',
    'prettier.config.mjs',
  ],
};

// Resolve declared tools without downloads or global executable fallback.
function workspaceDirectories(root, file) {
  const target = resolve(root, file);
  const rel = relative(root, target);
  if (!rel || rel === '..' || rel.startsWith('../') || isAbsolute(rel))
    throw new Error('Invalid workspace path');
  const dirs = [];
  for (let dir = dirname(target); ; dir = dirname(dir)) {
    dirs.push(dir);
    if (dir === root) return dirs;
  }
}

function workspaceManifest(dir) {
  const path = join(dir, 'package.json');
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
}

function workspaceDeclarations(dir, configOnly) {
  const manifest = workspaceManifest(dir);
  const deps = {
    ...manifest.dependencies,
    ...manifest.devDependencies,
    ...manifest.optionalDependencies,
  };
  return engines.flatMap((engine) => {
    const dependency = engine === 'biome' ? '@biomejs/biome' : engine;
    const configured = configs[engine].some((name) => existsSync(join(dir, name)));
    if (!configured && (configOnly || !Object.hasOwn(deps, dependency))) return [];
    return [{ engine, cwd: dir, configured }];
  });
}

function installedTool(declaration, dirs) {
  const { engine, cwd } = declaration;
  const binary = dirs
    .slice(dirs.indexOf(cwd))
    .map((dir) => join(dir, 'node_modules', '.bin', engine))
    .find(existsSync);
  return binary ? { engine, binary, cwd } : null;
}

function selectTool(declarations, dirs, names) {
  for (const cwd of dirs) {
    const candidates = declarations
      .filter((item) => item.cwd === cwd && names.includes(item.engine))
      .sort(
        (a, b) =>
          Number(b.configured) - Number(a.configured) ||
          names.indexOf(a.engine) - names.indexOf(b.engine),
      );
    if (!candidates.length) continue;
    const selected = candidates[0];
    const tool = installedTool(selected, dirs);
    if (!tool) throw new Error('Configured tool unavailable: ' + selected.engine);
    return tool;
  }
  return null;
}

export function resolveAutofixTools(root, file, { configOnly = false } = {}) {
  root = resolve(root);
  const dirs = workspaceDirectories(root, file);
  const declarations = dirs.flatMap((dir) => workspaceDeclarations(dir, configOnly));
  const available = {};
  for (const declaration of declarations) {
    if (available[declaration.engine]) continue;
    const tool = installedTool(declaration, dirs);
    if (tool) available[declaration.engine] = tool;
  }
  return {
    lint: selectTool(declarations, dirs, ['oxlint', 'biome', 'eslint']),
    format: selectTool(declarations, dirs, ['oxfmt', 'biome', 'prettier']),
    available,
  };
}
