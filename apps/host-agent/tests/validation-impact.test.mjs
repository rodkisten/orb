import assert from 'node:assert/strict';
import { test } from 'node:test';

import { planValidation, planValidationSafely } from '../src/validation/impact.mjs';

const packages = [
  {
    directory: 'packages/core',
    manifest: {
      name: '@test/core',
      scripts: {
        typecheck: 'tsc',
        test: 'node --test',
      },
    },
  },
  {
    directory: 'packages/ui',
    manifest: {
      name: '@test/ui',
      dependencies: {
        '@test/core': 'workspace:*',
      },
      scripts: {
        typecheck: 'tsc',
      },
    },
  },
  {
    directory: 'apps/web',
    manifest: {
      name: '@test/web',
      devDependencies: {
        '@test/ui': 'workspace:*',
      },
      scripts: {
        typecheck: 'tsc',
        test: 'vitest run',
      },
    },
  },
  {
    directory: 'apps/relay',
    manifest: {
      name: '@test/relay',
      scripts: {
        test: 'node --test',
      },
    },
  },
];

function plan(profile, ...changedFiles) {
  return planValidation({
    packages,
    profile,
    changedFiles,
  });
}

function names(result) {
  return result.packages.map((item) => item.name);
}

test('fast selects directly modified packages', () => {
  const result = plan('fast', 'packages/core/src/index.ts');

  assert.deepEqual(names(result), ['@test/core']);
  assert.equal(result.requiresRootValidation, false);
});

test('affected includes transitive consumers', () => {
  const result = plan('affected', 'packages/core/src/index.ts');

  assert.deepEqual(names(result), ['@test/core', '@test/ui', '@test/web']);

  assert.equal(result.directPackages, 1);
  assert.equal(result.affectedPackages, 3);
});

test('unrelated applications remain excluded', () => {
  const result = plan('affected', 'apps/relay/src/index.ts');

  assert.deepEqual(names(result), ['@test/relay']);
});

test('release always requires root validation', () => {
  const result = plan('release', 'apps/relay/src/index.ts');

  assert.equal(result.mode, 'full');
  assert.equal(result.requiresRootValidation, true);
  assert.equal(result.affectedPackages, 4);
});

test('lockfile changes require root validation', () => {
  const result = plan('fast', 'pnpm-lock.yaml');

  assert.equal(result.mode, 'full');
  assert.equal(result.affectedPackages, 4);
});

test('manifest changes require root validation', () => {
  assert.equal(plan('affected', 'packages/core/package.json').requiresRootValidation, true);
});

test('unknown files require root validation', () => {
  assert.equal(plan('fast', 'scripts/generate.ts').requiresRootValidation, true);
});

test('nested package configuration requires root validation', () => {
  assert.equal(plan('affected', 'apps/web/tsconfig.json').requiresRootValidation, true);
});

test('duplicate paths do not duplicate packages', () => {
  const result = plan('affected', 'apps/relay/a.ts', 'apps/relay/b.ts', 'apps/relay/a.ts');

  assert.equal(result.affectedPackages, 1);
});

test('empty changes produce an empty fast plan', () => {
  assert.equal(plan('fast').affectedPackages, 0);
});

test('invalid paths fail closed', () => {
  assert.throws(() => plan('fast', '../outside.ts'), /INVALID_IMPACT_PATH/);
});

test('ambiguous workspaces fail closed', () => {
  const result = planValidationSafely({
    packages: [...packages, packages[0]],
    changedFiles: ['apps/web/src/index.ts'],
  });

  assert.equal(result.requiresRootValidation, true);
});

test('cyclic dependency graphs terminate', () => {
  const result = planValidation({
    profile: 'affected',
    changedFiles: ['a/index.ts'],
    packages: [
      {
        directory: 'a',
        manifest: {
          name: 'a',
          dependencies: { b: 'workspace:*' },
        },
      },
      {
        directory: 'b',
        manifest: {
          name: 'b',
          dependencies: { a: 'workspace:*' },
        },
      },
    ],
  });

  assert.equal(result.affectedPackages, 2);
});

test('package scripts are discovered without inventing gates', () => {
  const result = plan('fast', 'apps/relay/src/index.ts');

  assert.deepEqual(result.packages[0].scripts, ['test']);
});

test('empty workspace requires root validation', () => {
  const result = planValidation({
    packages: [],
    changedFiles: [],
  });

  assert.equal(result.requiresRootValidation, true);
});
