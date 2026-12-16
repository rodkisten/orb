import { inspectProject, createPlan } from '../planner.mjs';
import { spawnCommand } from '../executor.mjs';

const recipes = new Set(['typecheck', 'oxlint', 'oxfmt', 'oxfmt-write', 'rust-check', 'rust-format-check', 'go-check', 'python-check']);

export async function runWorktreeRecipe(directory, recipe, { run = spawnCommand, inspect = inspectProject } = {}) {
  if (!recipes.has(recipe)) throw new Error('WORKTREE_RECIPE_NOT_ALLOWED');
  const plan = createPlan(await inspect(directory), recipe);
  const signal = AbortSignal.timeout(120000);
  const env = Object.fromEntries(
    ['HOME', 'USER', 'PATH', 'LANG', 'LC_ALL'].filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]),
  );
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
      await run(step.argv, { cwd: directory, env, signal, onOutput });
      completed.push(step.name);
    } catch {
      return { status: 'failed', completed, failedStep: step.name, logs };
    }
  }
  return { status: 'succeeded', completed, logs };
}
