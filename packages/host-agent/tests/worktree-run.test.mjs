import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorktreeRecipe } from '../src/worktrees/run.mjs';

const inspect = async () => ({ manager: 'pnpm', scripts: { typecheck: 'tsc' }, packages: {} });

test('rejects administrative recipes before inspecting the project', async () => {
  for (const recipe of ['exec', 'update', 'self-update', 'rust-format', 'standards-distribute']) {
    await assert.rejects(runWorktreeRecipe('/isolated', recipe, {
      inspect: async () => assert.fail('unexpected inspection'),
    }), /WORKTREE_RECIPE_NOT_ALLOWED/);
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
  assert.deepEqual(calls, [['pnpm', 'install', '--frozen-lockfile'], ['pnpm', 'run', 'typecheck']]);
});

test('failed installation prevents typecheck', async () => {
  let calls = 0;
  const result = await runWorktreeRecipe('/isolated', 'typecheck', {
    inspect,
    run: async () => { calls++; throw new Error('private error'); },
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, { status: 'failed', completed: [], failedStep: 'pnpm:install', logs: [] });
});
