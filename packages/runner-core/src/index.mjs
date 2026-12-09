import { repositoryInScope } from './repository-policy.mjs';

const pnpmOffline = '--config.verify-deps-before-run=false';

const tasks = Object.freeze({
  'oxfmt-check': ['node', '/opt/orb-tools/oxc-check.mjs', 'oxfmt-check'],
  oxlint: ['node', '/opt/orb-tools/oxc-check.mjs', 'oxlint'],
  'oxlint-type-aware': ['node', '/opt/orb-tools/oxc-check.mjs', 'oxlint-type-aware'],
  'oxlint-type-check': ['node', '/opt/orb-tools/oxc-check.mjs', 'oxlint-type-check'],
  'code-standards': ['node', '/opt/orb-tools/oxc-check.mjs', 'code-standards'],
  'git-status': ['git', 'status', '--short', '--branch'],
  'git-head': ['git', 'rev-parse', 'HEAD'],
  'git-log': ['git', 'log', '-1', '--oneline', '--decorate=short'],
  'git-diff': ['git', 'diff', '--stat'],
  'format-diff': ['node', '/opt/orb-tools/format-diff.mjs'],
  'format-diff-oxfmt': ['node', '/opt/orb-tools/format-diff.mjs', 'oxfmt'],
  'format-diff-prettier': ['node', '/opt/orb-tools/format-diff.mjs', 'prettier'],

  'rust-check': ['cargo', 'check', '--locked', '--offline'],
  'rust-test': ['cargo', 'test', '--locked', '--offline'],
  'rust-build': ['cargo', 'build', '--locked', '--offline'],
  'rust-format': ['cargo', 'fmt', '--all', '--', '--check'],
  'python-test': ['python', '-m', 'pytest', '-p', 'no:cacheprovider'],
  'python-check': ['python', '-m', 'ruff', 'check', '.'],
  'python-format': ['python', '-m', 'ruff', 'format', '--check', '.'],
  'npm-test': ['npm', 'test'],
  'npm-build': ['npm', 'run', 'build'],
  'npm-typecheck': ['npm', 'run', 'typecheck'],
  'npm-format': ['npm', 'exec', '--offline', '--', 'prettier', '--check', '.'],
  'affected-typecheck': ['node', '/opt/orb-tools/affected-check.mjs', 'typecheck'],
  'affected-test': ['node', '/opt/orb-tools/affected-check.mjs', 'test'],
  typecheck: ['pnpm', pnpmOffline, '-r', '--workspace-concurrency=1', '--if-present', 'typecheck'],
  test: ['pnpm', pnpmOffline, 'test'],
  build: ['pnpm', pnpmOffline, '-r', '--workspace-concurrency=1', '--if-present', 'build'],
  format: ['pnpm', pnpmOffline, 'exec', 'prettier', '--check', '.'],
});

export function createExecutionPlan(input, allowedRepositories) {
  if (!input || typeof input !== 'object') throw new Error('Invalid input');
  const { repository, sha, task, args } = input;
  if (!repositoryInScope(repository, allowedRepositories))
    throw new Error('Repository outside configured owner scope or invalid');
  if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/.test(sha))
    throw new Error('Immutable commit SHA required');
  const cli = task === 'git' || task === 'gh';
  if (typeof task !== 'string' || (!cli && !Object.hasOwn(tasks, task)))
    throw new Error('Unsupported task');
  if (
    (cli &&
      (!Array.isArray(args) ||
        args.length > 64 ||
        args.some((a) => typeof a !== 'string' || a.includes('\0')) ||
        new TextEncoder().encode(JSON.stringify(args)).length > 6000)) ||
    (!cli && args !== undefined && (!Array.isArray(args) || args.length !== 0))
  )
    throw new Error('Invalid CLI arguments');
  const isCompilerTask = [
    'oxlint-type-aware',
    'oxlint-type-check',
    'code-standards',
    'typecheck',
    'npm-typecheck',
    'affected-typecheck',
    'affected-test',
    'test',
    'npm-test',
    'build',
    'npm-build',
  ].includes(task);
  return {
    repository: repository.toLowerCase(),
    sha,
    task,
    argv: cli ? [task, ...args] : [...tasks[task]],
    limits: {
      timeoutSeconds: isCompilerTask ? 600 : 300,
      memoryBytes: isCompilerTask ? 4 * 1073741824 : 1073741824,
      cpu: isCompilerTask ? 2 : 1,
      ...(isCompilerTask ? { nodeHeapMiB: 3072 } : {}),
      pids: 128,
      outputBytes: 1048576,
    },
    isolation: {
      network: 'none',
      rootFilesystem: 'readonly',
      user: '10001:10001',
      capabilities: 'none',
    },
  };
}
