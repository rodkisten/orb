import { applyDependencyMode, configureDependencyArgv } from './dependency-mode.mjs';
import { inspectProject, createPlan } from '../planner.mjs';
import { spawnCommand } from '../executor.mjs';
import { resolveToolchainPath } from '../toolchain-path.mjs';

const recipes = new Set([
  'typecheck',
  'oxlint',
  'oxfmt',
  'oxfmt-write',
  'rust-check',
  'rust-format-check',
  'go-check',
  'python-check',
]);

export function classifyWorktreeFailure(error) {
  const output = [error?.message, error?.stderr, error?.stdout].filter(Boolean).join('\n');

  const rules = [
    ['registry_auth', /ERR_PNPM_FETCH_40[13]|unauthorized|authentication required/i],
    ['lockfile', /ERR_PNPM_OUTDATED_LOCKFILE|ERR_PNPM_LOCKFILE_CONFIG_MISMATCH/i],
    ['offline_cache', /ERR_PNPM_NO_OFFLINE_TARBALL|ERR_PNPM_NO_OFFLINE_META/i],
    [
      'dependency_policy',
      /ERR_PNPM_IGNORED_BUILDS|ERR_PNPM_TRUST_POLICY|ERR_PNPM_MINIMUM_RELEASE_AGE/i,
    ],
    ['disk_full', /ENOSPC|no space left/i],
    ['network', /ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN/i],
    ['permissions', /EACCES|permission denied/i],
    ['tool_missing', /ENOENT|command not found|not provided by the active/i],
  ];

  const category =
    error?.name === 'TimeoutError'
      ? 'timeout'
      : error?.name === 'AbortError'
        ? 'canceled'
        : (rules.find(([, pattern]) => pattern.test(output))?.[0] ?? 'process_failed');

  return {
    category,
    exitCode: Number.isInteger(error?.code) ? error.code : null,
  };
}

export function prepareWorktreeArgv(argv) {
  if (
    argv[0] === 'pnpm' &&
    argv[1] === 'install' &&
    !argv.includes('--prefer-offline') &&
    !argv.includes('--offline')
  ) {
    return [...argv, '--prefer-offline'];
  }

  return argv;
}

export async function runWorktreeRecipe(
  directory,
  recipe,
  { run = spawnCommand, inspect = inspectProject } = {},
) {
  if (!recipes.has(recipe)) throw new Error('WORKTREE_RECIPE_NOT_ALLOWED');
  const plan = createPlan(await inspect(directory), recipe);
  const signal = AbortSignal.timeout(300000);
  const env = Object.fromEntries(
    [
      'HOME',
      'USER',
      'PATH',
      'LANG',
      'LC_ALL',
      'XDG_CACHE_HOME',
      'XDG_DATA_HOME',
      'XDG_CONFIG_HOME',
      'PNPM_HOME',
      'COREPACK_HOME',
      'MISE_DATA_DIR',
      'MISE_CONFIG_DIR',
    ]
      .filter((key) => process.env[key] !== undefined)
      .map((key) => [key, process.env[key]]),
  );
  env.PATH = await resolveToolchainPath(env.PATH ?? '/usr/bin:/bin', env.HOME);
  const dependencyMode = await applyDependencyMode(directory, env);
  env.CI = '1';
  env.GIT_TERMINAL_PROMPT = '0';
  const completed = [];
  const logs = [];
  let bytes = 0;
  const onOutput = (stream, chunk) => {
    const remaining = 32768 - bytes;
    if (remaining <= 0) return;
    const data = chunk.subarray(0, remaining);
    bytes += data.length;
    logs.push({ stream, text: data.toString('utf8') });
  };
  for (const step of plan.steps) {
    try {
      await run(configureDependencyArgv(prepareWorktreeArgv(step.argv), dependencyMode), {
        cwd: directory,
        env,
        signal,
        onOutput,
      });
      completed.push(step.name);
    } catch (error) {
      const diagnostic = classifyWorktreeFailure(error);

      logs.push({
        stream: 'stderr',
        text:
          '[orb-worktree] ' +
          JSON.stringify({
            step: step.name,
            ...diagnostic,
          }) +
          '\n',
      });

      return {
        status: 'failed',
        completed,
        failedStep: step.name,
        logs,
      };
    }
  }
  return { status: 'succeeded', completed, logs };
}
