export const developmentRuntimeFlags = Object.freeze({
  tsc: ['-p', '--project', '--incremental', '--diagnostics', '--extendedDiagnostics'],
  vitest: ['--coverage', '--passWithNoTests', '--run', '--silent'],
  jest: ['--coverage', '--passWithNoTests', '--verbose'],
  bun: ['--coverage', '--version'],
  python3: ['--version'],
  pytest: ['--cov', '--cov-report', '--durations', '--version'],
  ruff: ['--statistics', '--show-files', '--version'],
  mypy: ['--version'],
  eslint: ['--version', '--cache'],
  prettier: ['--version'],
});

export const developmentSubcommandFlags = Object.freeze({
  cargo: [
    '-p',
    '--package',
    '--all',
    '--features',
    '--target',
    '--test',
    '--bin',
    '--example',
    '--examples',
    '--tests',
    '--benches',
    '--color',
    '--frozen',
  ],
  go: [
    '-coverprofile',
    '-covermode',
    '-timeout',
    '-run',
    '-bench',
    '-benchmem',
    '-parallel',
    '-count',
    '-shuffle',
    '-failfast',
  ],
  git: ['--check', '--numstat', '--summary', '--full-index', '--no-ext-diff'],
  npm: ['--coverage', '--fix', '--mode', '--watch'],
  pnpm: ['--coverage', '--fix', '--mode', '--watch'],
  yarn: ['--coverage', '--fix', '--mode', '--watch'],
});

export function hasDevelopmentFlag(executable, flag, group) {
  return (group[executable] ?? []).includes(flag);
}
