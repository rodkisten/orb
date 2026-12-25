import { posix } from 'node:path';

const fields = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

const profiles = new Set(['fast', 'affected', 'release']);

function normalizePath(value) {
  if (typeof value !== 'string' || !value || value.includes('\\') || value.includes('\0')) {
    throw new Error('INVALID_IMPACT_PATH');
  }

  const path = posix.normalize(value);

  if (path === '.' || path === '..' || path.startsWith('../') || path.startsWith('/')) {
    throw new Error('INVALID_IMPACT_PATH');
  }

  return path;
}

function dependenciesOf(manifest) {
  return new Set(fields.flatMap((field) => Object.keys(manifest[field] ?? {})));
}

function recordOf(item) {
  const manifest = item.manifest;
  const directory = normalizePath(item.directory);

  if (typeof manifest?.name !== 'string' || !manifest.name) {
    throw new Error('INVALID_WORKSPACE_PACKAGE');
  }

  return {
    name: manifest.name,
    directory,
    dependencies: dependenciesOf(manifest),
    scripts: manifest.scripts ?? {},
  };
}

function graphOf(packages) {
  const records = packages.map(recordOf);
  const names = new Set();
  const directories = new Set();

  for (const record of records) {
    if (names.has(record.name) || directories.has(record.directory)) {
      throw new Error('AMBIGUOUS_WORKSPACE_GRAPH');
    }

    names.add(record.name);
    directories.add(record.directory);
  }

  return records.sort((a, b) => b.directory.length - a.directory.length);
}

function ownerOf(path, records) {
  return records.find(
    (record) => path === record.directory || path.startsWith(record.directory + '/'),
  );
}

function isGlobalInput(path) {
  const basename = posix.basename(path);

  return (
    basename === 'package.json' ||
    basename === 'pnpm-lock.yaml' ||
    basename === 'pnpm-workspace.yaml' ||
    basename === '.npmrc' ||
    basename === 'turbo.json' ||
    basename === 'Cargo.toml' ||
    basename === 'Cargo.lock' ||
    basename === 'go.mod' ||
    basename === 'go.sum' ||
    /^tsconfig.*\.json$/.test(basename) ||
    /^(vite|vitest|oxlint|oxfmt|eslint|babel)/.test(basename) ||
    path.startsWith('.github/') ||
    path.startsWith('patches/') ||
    path.startsWith('vendor/')
  );
}

function expandDependents(records, affected) {
  let changed = true;

  while (changed) {
    changed = false;

    for (const record of records) {
      if (affected.has(record.name)) continue;

      if ([...record.dependencies].some((name) => affected.has(name))) {
        affected.add(record.name);
        changed = true;
      }
    }
  }

  return affected;
}

function scriptsFor(record) {
  return ['typecheck', 'test'].filter((script) => typeof record.scripts[script] === 'string');
}

function collectImpact(records, changedFiles) {
  const direct = new Set();
  const reasons = new Set();

  for (const rawPath of changedFiles) {
    const path = normalizePath(rawPath);

    if (isGlobalInput(path)) {
      reasons.add('global-input:' + path);
      continue;
    }

    const owner = ownerOf(path, records);

    if (!owner) {
      reasons.add('unknown-owner:' + path);
      continue;
    }

    direct.add(owner.name);
  }

  return { direct, reasons };
}

function makeResult(records, direct, selected, reasons, profile) {
  const packages = records
    .filter((record) => selected.has(record.name))
    .map((record) => ({
      name: record.name,
      directory: record.directory,
      direct: direct.has(record.name),
      scripts: scriptsFor(record),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    profile,
    mode: reasons.size ? 'full' : profile,
    reasons: [...reasons].sort(),
    requiresRootValidation: reasons.size > 0,
    totalPackages: records.length,
    directPackages: direct.size,
    affectedPackages: packages.length,
    packages,
  };
}

export function planValidation({ packages, changedFiles, profile = 'affected' }) {
  if (!profiles.has(profile)) {
    throw new Error('INVALID_VALIDATION_PROFILE');
  }

  const records = graphOf(packages);
  const { direct, reasons } = collectImpact(records, changedFiles);

  if (!records.length) {
    reasons.add('empty-workspace');
  }

  if (profile === 'release') {
    reasons.add('release-profile');
  }

  const selected = reasons.size ? new Set(records.map((record) => record.name)) : new Set(direct);

  if (!reasons.size && profile === 'affected') {
    expandDependents(records, selected);
  }

  return makeResult(records, direct, selected, reasons, profile);
}

export function planValidationSafely(input) {
  try {
    return planValidation(input);
  } catch {
    return {
      profile: input.profile ?? 'affected',
      mode: 'full',
      reasons: ['invalid-workspace-or-input'],
      requiresRootValidation: true,
      packages: [],
    };
  }
}
