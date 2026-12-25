import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const updater = readFileSync(
  new URL('../../../deploy/host-agent/self-update.sh', import.meta.url),
  'utf8',
);

const env = { ...process.env };
delete env.BASH_ENV;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'orb-update-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function git(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function commit(repo, message) {
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-qm', message]);
  return git(repo, ['rev-parse', 'HEAD']);
}

function layout(repo, name) {
  const path = join(repo, name);
  mkdirSync(join(path, 'src'), { recursive: true });
  writeFileSync(join(path, 'package.json'), '{"name":"@orb/host-agent","type":"module"}');
  writeFileSync(join(path, 'src/service.mjs'), 'export const healthy = true;\n');
  writeFileSync(join(path, 'src/main.mjs'), 'export const main = true;\n');
}

function createRepository(root) {
  const repo = join(root, 'repo');
  mkdirSync(repo);

  git(repo, ['init', '-q', '-b', 'main']);
  git(repo, ['config', 'user.name', 'Fixture']);
  git(repo, ['config', 'user.email', 'fixture@example.invalid']);

  return repo;
}

function resolveArchive(repo, head, output) {
  const start = updater.indexOf('# Resolve the synchronized immutable Git tree.');
  const end = updater.indexOf('release="$runtime_root/$head"', start);

  assert.ok(start >= 0 && end > start);

  const resolver = updater.slice(start, end);

  const archive = updater
    .split('\n')
    .find((line) => line.includes('git -C "$repo" archive "$head"'));

  assert.ok(archive);

  const script = [
    'set -euo pipefail',
    'repo="$1"',
    'head="$2"',
    'next="$3"',
    resolver,
    archive,
  ].join('\n');

  return spawnSync('bash', ['-c', script, '_', repo, head, output], { encoding: 'utf8', env });
}

test('archives both immutable repository layouts', (t) => {
  const root = fixture(t);
  const repo = createRepository(root);

  layout(repo, 'packages/host-agent');
  const legacy = commit(repo, 'legacy');

  mkdirSync(join(repo, 'apps'));

  renameSync(join(repo, 'packages/host-agent'), join(repo, 'apps/host-agent'));

  const modern = commit(repo, 'modern');

  for (const [sha, name] of [
    [legacy, 'packages/host-agent'],
    [modern, 'apps/host-agent'],
  ]) {
    const output = join(root, sha);
    mkdirSync(output);

    const result = resolveArchive(repo, sha, output);

    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(name));

    assert.equal(
      JSON.parse(readFileSync(join(output, 'package.json'), 'utf8')).name,
      '@orb/host-agent',
    );

    execFileSync(process.execPath, [
      '--input-type=module',
      '-e',
      'await import(process.argv[1])',
      join(output, 'src/service.mjs'),
    ]);
  }
});

test('rejects missing and ambiguous layouts', (t) => {
  const root = fixture(t);
  const repo = createRepository(root);

  writeFileSync(join(repo, 'README'), 'fixture');
  const missing = commit(repo, 'missing');

  layout(repo, 'packages/host-agent');
  layout(repo, 'apps/host-agent');

  const ambiguous = commit(repo, 'ambiguous');

  for (const sha of [missing, ambiguous]) {
    const output = join(root, sha);
    mkdirSync(output);

    const result = resolveArchive(repo, sha, output);

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /missing or ambiguous/);
    assert.deepEqual(readdirSync(output), []);
  }
});
