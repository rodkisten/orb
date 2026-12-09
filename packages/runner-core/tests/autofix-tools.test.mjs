import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { resolveAutofixTools } from '../src/autofix-tools.mjs';

test('resolves nested workspace tools and hoisted binaries without downloads', () => {
  const root = mkdtempSync(join(tmpdir(), 'orb-tools-'));
  try {
    mkdirSync(join(root, 'apps/web/src'), { recursive: true });
    mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ devDependencies: { prettier: '3', eslint: '9' } }),
    );
    writeFileSync(
      join(root, 'apps/web/package.json'),
      JSON.stringify({ devDependencies: { oxlint: '1' } }),
    );
    for (const name of ['prettier', 'eslint', 'oxlint'])
      writeFileSync(join(root, 'node_modules/.bin', name), '');
    const result = resolveAutofixTools(root, 'apps/web/src/index.ts');
    assert.equal(result.lint.engine, 'oxlint');
    assert.equal(result.lint.cwd, join(root, 'apps/web'));
    assert.equal(result.format.engine, 'prettier');
    assert.equal(resolveAutofixTools(root, 'index.ts').lint.engine, 'eslint');
    assert.throws(() => resolveAutofixTools(root, '../outside.ts'), /Invalid workspace/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('missing declared tools fail closed', () => {
  const root = mkdtempSync(join(tmpdir(), 'orb-tools-'));
  try {
    writeFileSync(join(root, 'package.json'), JSON.stringify({ devDependencies: { oxlint: '1' } }));
    assert.throws(
      () => resolveAutofixTools(root, 'index.ts'),
      /Configured tool unavailable: oxlint/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('configured Oxfmt wins over legacy Prettier dependency', () => {
  const root = mkdtempSync(join(tmpdir(), 'orb-tools-'));
  try {
    mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ devDependencies: { prettier: '3' } }),
    );
    writeFileSync(join(root, '.oxfmtrc.json'), '{}');
    writeFileSync(join(root, 'node_modules/.bin/prettier'), '');

    assert.throws(
      () => resolveAutofixTools(root, 'index.ts'),
      /Configured tool unavailable: oxfmt/,
    );

    writeFileSync(join(root, 'node_modules/.bin/oxfmt'), '');
    assert.equal(resolveAutofixTools(root, 'index.ts').format.engine, 'oxfmt');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('undeclared binaries are never selected', () => {
  const root = mkdtempSync(join(tmpdir(), 'orb-tools-'));
  try {
    mkdirSync(join(root, 'node_modules/.bin'), { recursive: true });
    writeFileSync(join(root, 'node_modules/.bin/oxfmt'), '');
    const result = resolveAutofixTools(root, 'index.ts');
    assert.equal(result.format, null);
    assert.equal(result.lint, null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
