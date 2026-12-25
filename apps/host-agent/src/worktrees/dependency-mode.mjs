import { lstat, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

export function dependencyModeFromEnv(env = process.env) {
  const mode = env.ORB_SHARED_DEPENDENCIES ?? 'off';

  if (!['off', 'global'].includes(mode)) {
    throw new Error('INVALID_SHARED_DEPENDENCY_MODE');
  }

  return mode;
}

function readVirtualStore(metadata) {
  const source = metadata.trim();

  if (source.startsWith('{')) {
    try {
      const parsed = JSON.parse(source);
      return typeof parsed.virtualStoreDir === 'string' ? parsed.virtualStoreDir : null;
    } catch {
      return null;
    }
  }

  const entries = metadata.split(/\r?\n/).filter((line) => /^virtualStoreDir\s*:/.test(line));

  if (entries.length !== 1) return null;

  const value = entries[0].replace(/^virtualStoreDir\s*:\s*/, '').trim();

  if (!value) return null;

  if (value.startsWith('"')) {
    try {
      const parsed = JSON.parse(value);
      return typeof parsed === 'string' ? parsed : null;
    } catch {
      return null;
    }
  }

  if (value.startsWith("'")) {
    if (!value.endsWith("'")) return null;
    return value.slice(1, -1).replace(/''/g, "'");
  }

  return value;
}

export function classifyVirtualStore(metadata, directory) {
  const value = readVirtualStore(metadata);

  if (!value || /[\r\n\0]/.test(value)) {
    return 'unknown';
  }

  const modules = join(directory, 'node_modules');
  const target = resolve(modules, value);

  if (target === join(modules, '.pnpm')) {
    return 'local';
  }

  if (/\/store\/v[0-9]+\/links\/?$/.test(target)) {
    return 'global';
  }

  return 'unknown';
}

export async function resolveDependencyMode(directory, env = process.env) {
  const preferred = dependencyModeFromEnv(env);
  const modules = join(directory, 'node_modules');

  try {
    const info = await lstat(modules);

    if (!info.isDirectory() || info.isSymbolicLink()) {
      return 'unknown';
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;

    return preferred === 'global' ? 'global' : 'local';
  }

  try {
    const path = join(modules, '.modules.yaml');
    const info = await lstat(path);

    if (!info.isFile() || info.isSymbolicLink()) {
      return 'unknown';
    }

    return classifyVirtualStore(await readFile(path, 'utf8'), directory);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;

    return 'unknown';
  }
}

export async function applyDependencyMode(directory, env, configuration = process.env) {
  const mode = await resolveDependencyMode(directory, configuration);

  if (mode === 'unknown') return mode;

  env.npm_config_enable_global_virtual_store = mode === 'global' ? 'true' : 'false';

  return mode;
}

export function configureDependencyArgv(argv, mode) {
  if (argv[0] !== 'pnpm' || mode === 'unknown') {
    return argv;
  }

  if (!['local', 'global'].includes(mode)) {
    throw new Error('INVALID_DEPENDENCY_MODE');
  }

  const flag = '--config.enable-global-virtual-store';
  const configured = argv.filter(
    (argument) => argument === flag || argument.startsWith(flag + '='),
  );

  if (configured.length > 0) {
    throw new Error('CONFLICTING_DEPENDENCY_CONFIGURATION');
  }

  return [argv[0], flag + '=' + String(mode === 'global'), ...argv.slice(1)];
}
