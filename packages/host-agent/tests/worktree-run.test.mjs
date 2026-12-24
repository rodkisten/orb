import test from 'node:test';
import assert from 'node:assert/strict';
import {
  runWorktreeRecipe,
  classifyWorktreeFailure,
  prepareWorktreeArgv,
} from '../src/worktrees/run.mjs';

const inspect = async () => ({ manager: 'pnpm', scripts: { typecheck: 'tsc' }, packages: {} });

test('rejects administrative recipes before inspecting the project', async () => {
  for (const recipe of ['exec', 'update', 'self-update', 'rust-format', 'standards-distribute']) {
    await assert.rejects(
      runWorktreeRecipe('/isolated', recipe, {
        inspect: async () => assert.fail('unexpected inspection'),
      }),
      /WORKTREE_RECIPE_NOT_ALLOWED/,
    );
  }
});

test('runs typecheck in the isolated directory', async () => {
  const calls = [];
  const result = await runWorktreeRecipe('/isolated', 'typecheck', {
    inspect,
    run: async (argv, options) => {
      calls.push(argv);
      assert.equal(options.cwd, '/isolated');
      assert.equal(options.env.CI, '1');
      assert.equal(options.env.GITHUB_TOKEN, undefined);
      assert.ok(options.signal);
    },
  });
  assert.equal(result.status, 'succeeded');
  assert.deepEqual(calls, [
    [
      'pnpm',
      '--config.enable-global-virtual-store=false',
      'install',
      '--frozen-lockfile',
      '--prefer-offline',
    ],
    ['pnpm', '--config.enable-global-virtual-store=false', 'run', 'typecheck'],
  ]);
});

test('failed installation prevents typecheck', async () => {
  let calls = 0;
  const result = await runWorktreeRecipe('/isolated', 'typecheck', {
    inspect,
    run: async () => {
      calls++;
      throw new Error('private error');
    },
  });
  assert.equal(calls, 1);
  assert.equal(result.status, 'failed');
  assert.equal(result.failedStep, 'pnpm:install');
  assert.deepEqual(result.completed, []);
  assert.equal(result.logs.length, 1);
  assert.match(result.logs[0].text, /process_failed/);
  assert.doesNotMatch(result.logs[0].text, /private error/);
});

test('worktree installation prefers cache without forcing offline', () => {
  assert.deepEqual(prepareWorktreeArgv(['pnpm', 'install', '--frozen-lockfile']), [
    'pnpm',
    'install',
    '--frozen-lockfile',
    '--prefer-offline',
  ]);

  assert.deepEqual(prepareWorktreeArgv(['pnpm', 'install', '--offline']), [
    'pnpm',
    'install',
    '--offline',
  ]);

  assert.deepEqual(prepareWorktreeArgv(['pnpm', 'exec', 'oxfmt']), ['pnpm', 'exec', 'oxfmt']);
});

test('worktree failures produce bounded diagnostics', () => {
  const cases = [
    ['ERR_PNPM_FETCH_401', 'registry_auth'],
    ['ERR_PNPM_FETCH_403', 'registry_auth'],
    ['ERR_PNPM_OUTDATED_LOCKFILE', 'lockfile'],
    ['ERR_PNPM_NO_OFFLINE_TARBALL', 'offline_cache'],
    ['ERR_PNPM_IGNORED_BUILDS', 'dependency_policy'],
    ['ENOSPC', 'disk_full'],
    ['EACCES', 'permissions'],
    ['ECONNRESET', 'network'],
    ['ENOENT', 'tool_missing'],
    ['arbitrary private output', 'process_failed'],
  ];

  for (const [message, category] of cases) {
    const result = classifyWorktreeFailure({
      message: message + ' private-token-example',
      code: 1,
    });

    assert.equal(result.category, category);
    assert.equal(result.exitCode, 1);
    assert.doesNotMatch(JSON.stringify(result), /private-token-example/);
  }
});

test('worktree reports install failures even without process output', async () => {
  const result = await runWorktreeRecipe('/isolated', 'typecheck', {
    inspect,
    run: async () => {
      throw Object.assign(new Error('ERR_PNPM_FETCH_403 private-token'), { code: 1 });
    },
  });

  assert.equal(result.status, 'failed');
  assert.equal(result.failedStep, 'pnpm:install');
  assert.match(result.logs[0].text, /registry_auth/);
  assert.doesNotMatch(result.logs[0].text, /private-token/);
});
