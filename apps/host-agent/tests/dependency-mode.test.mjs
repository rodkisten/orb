import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  applyDependencyMode,
  classifyVirtualStore,
  configureDependencyArgv,
  dependencyModeFromEnv,
  resolveDependencyMode,
} from '../src/worktrees/dependency-mode.mjs';

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'orb-dependency-mode-'));

  t.after(() =>
    rm(directory, {
      recursive: true,
      force: true,
    }),
  );

  return directory;
}

async function metadata(directory, store) {
  const modules = join(directory, 'node_modules');

  await mkdir(modules, { recursive: true });

  await writeFile(join(modules, '.modules.yaml'), 'virtualStoreDir: ' + store + '\n');
}

test('shared dependency mode is opt-in', () => {
  assert.equal(dependencyModeFromEnv({}), 'off');

  assert.equal(
    dependencyModeFromEnv({
      ORB_SHARED_DEPENDENCIES: 'global',
    }),
    'global',
  );

  assert.throws(() =>
    dependencyModeFromEnv({
      ORB_SHARED_DEPENDENCIES: 'invalid',
    }),
  );
});

test('fresh worktree honors configured mode', async (t) => {
  const directory = await fixture(t);

  assert.equal(await resolveDependencyMode(directory, {}), 'local');

  assert.equal(
    await resolveDependencyMode(directory, {
      ORB_SHARED_DEPENDENCIES: 'global',
    }),
    'global',
  );
});

test('existing local installation is preserved', async (t) => {
  const directory = await fixture(t);

  await metadata(directory, '.pnpm');

  assert.equal(
    await resolveDependencyMode(directory, {
      ORB_SHARED_DEPENDENCIES: 'global',
    }),
    'local',
  );
});

test('existing global installation remains consistent', async (t) => {
  const directory = await fixture(t);

  await metadata(directory, '/home/test/.local/share/pnpm/store/v11/links');

  const env = {};

  assert.equal(await applyDependencyMode(directory, env, {}), 'global');

  assert.equal(env.npm_config_enable_global_virtual_store, 'true');
});

test('evicted installation adopts configured mode', async (t) => {
  const directory = await fixture(t);

  await metadata(directory, '.pnpm');

  await rm(join(directory, 'node_modules'), {
    recursive: true,
  });

  const env = {};

  await applyDependencyMode(directory, env, {
    ORB_SHARED_DEPENDENCIES: 'global',
  });

  assert.equal(env.npm_config_enable_global_virtual_store, 'true');
});

test('unknown metadata is not silently migrated', async (t) => {
  const directory = await fixture(t);

  await mkdir(join(directory, 'node_modules'));

  const env = {};

  assert.equal(
    await applyDependencyMode(directory, env, {
      ORB_SHARED_DEPENDENCIES: 'global',
    }),
    'unknown',
  );

  assert.deepEqual(env, {});
});

test('symlinked node_modules is not trusted', async (t) => {
  const directory = await fixture(t);
  const target = join(directory, 'other');

  await mkdir(target);
  await symlink(target, join(directory, 'node_modules'));

  assert.equal(await resolveDependencyMode(directory, {}), 'unknown');
});

test('unsupported custom stores remain unknown', () => {
  assert.equal(classifyVirtualStore('virtualStoreDir: /custom/location', '/project'), 'unknown');
});

test('JSON metadata supports local and global stores', () => {
  assert.equal(
    classifyVirtualStore(JSON.stringify({ virtualStoreDir: '.pnpm' }), '/project'),
    'local',
  );

  assert.equal(
    classifyVirtualStore(
      JSON.stringify({
        virtualStoreDir: '/home/test/store/v11/links',
      }),
      '/project',
    ),
    'global',
  );
});

test('quoted YAML storage metadata is supported', () => {
  assert.equal(classifyVirtualStore('virtualStoreDir: ".pnpm"\n', '/project'), 'local');

  assert.equal(classifyVirtualStore("virtualStoreDir: '.pnpm'\n", '/project'), 'local');
});

test('ambiguous metadata remains unknown', () => {
  assert.equal(
    classifyVirtualStore(
      'virtualStoreDir: .pnpm\n' + 'virtualStoreDir: /custom/location\n',
      '/project',
    ),
    'unknown',
  );
});

test('malformed metadata remains unknown', () => {
  assert.equal(classifyVirtualStore('{"virtualStoreDir":', '/project'), 'unknown');

  assert.equal(classifyVirtualStore('virtualStoreDir: ".pnpm', '/project'), 'unknown');
});

test('explicit pnpm configuration applies to installs', () => {
  assert.deepEqual(configureDependencyArgv(['pnpm', 'install', '--frozen-lockfile'], 'global'), [
    'pnpm',
    '--config.enable-global-virtual-store=true',
    'install',
    '--frozen-lockfile',
  ]);
});

test('explicit pnpm configuration applies to scripts', () => {
  assert.deepEqual(
    configureDependencyArgv(['pnpm', '--filter', '@orb/host-agent', 'test'], 'global'),
    ['pnpm', '--config.enable-global-virtual-store=true', '--filter', '@orb/host-agent', 'test'],
  );
});

test('explicit pnpm configuration preserves local mode', () => {
  assert.deepEqual(configureDependencyArgv(['pnpm', 'typecheck'], 'local'), [
    'pnpm',
    '--config.enable-global-virtual-store=false',
    'typecheck',
  ]);
});

test('unknown mode and other tools remain unchanged', () => {
  const pnpm = ['pnpm', 'install'];
  const cargo = ['cargo', 'check'];
  const npm = ['npm', 'ci'];

  assert.equal(configureDependencyArgv(pnpm, 'unknown'), pnpm);

  assert.equal(configureDependencyArgv(cargo, 'global'), cargo);

  assert.equal(configureDependencyArgv(npm, 'global'), npm);
});

test('conflicting explicit configuration is rejected', () => {
  assert.throws(
    () =>
      configureDependencyArgv(
        ['pnpm', '--config.enable-global-virtual-store=false', 'install'],
        'global',
      ),
    /CONFLICTING_DEPENDENCY_CONFIGURATION/,
  );
});

test('all pnpm recipe steps preserve the selected store', () => {
  const steps = [
    ['pnpm', 'install', '--frozen-lockfile'],
    ['pnpm', 'run', 'typecheck'],
    ['pnpm', 'exec', 'oxlint'],
    ['pnpm', '--filter', '@orb/host-agent', 'test'],
  ];

  for (const mode of ['local', 'global']) {
    const flag = '--config.enable-global-virtual-store=' + String(mode === 'global');

    for (const step of steps) {
      const configured = configureDependencyArgv(step, mode);

      assert.equal(configured[0], 'pnpm');
      assert.equal(configured[1], flag);
      assert.deepEqual(configured.slice(2), step.slice(1));
      assert.notEqual(configured, step);
    }
  }
});
