import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  discoverDependencies,
  evictDependencies,
  isSafeDependency,
} from '../src/worktrees/storage-eviction.mjs';

async function fixture(t) {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'orb-storage-')));

  t.after(() =>
    rm(directory, {
      recursive: true,
      force: true,
    }),
  );

  const runGit = async (cwd, args) =>
    execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
    });

  await runGit(directory, ['init', '-q']);

  await writeFile(join(directory, '.gitignore'), 'node_modules/\n.env\n');

  await writeFile(join(directory, '.env'), 'TEST_SECRET=preserve');

  await mkdir(join(directory, 'node_modules'));

  await writeFile(join(directory, 'node_modules', 'package.json'), '{}');

  return { directory, runGit };
}

test('discovers ignored dependencies but preserves other files', async (t) => {
  const { directory, runGit } = await fixture(t);

  const candidates = await discoverDependencies(directory, runGit);

  assert.deepEqual(candidates, [join(directory, 'node_modules')]);

  const result = await evictDependencies({
    directory,
    runGit,
    candidates,
    verify: async () => true,
  });

  assert.deepEqual(result.removed, ['node_modules']);

  await assert.rejects(access(join(directory, 'node_modules')));

  await access(join(directory, '.env'));
});

test('tracked dependency files are protected', async (t) => {
  const { directory, runGit } = await fixture(t);

  await runGit(directory, ['add', '-f', 'node_modules/package.json']);

  assert.deepEqual(await discoverDependencies(directory, runGit), []);
});

test('non-ignored dependencies are protected', async (t) => {
  const { directory, runGit } = await fixture(t);

  await writeFile(join(directory, '.gitignore'), '.env\n');

  assert.deepEqual(await discoverDependencies(directory, runGit), []);
});

test('dependency symlinks are not traversed', async (t) => {
  const { directory, runGit } = await fixture(t);

  await mkdir(join(directory, 'external'));

  await symlink(join(directory, 'external'), join(directory, 'external', 'node_modules'));

  assert.equal(
    await isSafeDependency(directory, join(directory, 'external', 'node_modules'), runGit),
    false,
  );
});

test('changed activity prevents eviction', async (t) => {
  const { directory, runGit } = await fixture(t);

  const candidates = await discoverDependencies(directory, runGit);

  const result = await evictDependencies({
    directory,
    runGit,
    candidates,
    verify: async () => false,
  });

  assert.deepEqual(result.removed, []);
  await access(join(directory, 'node_modules'));
});
