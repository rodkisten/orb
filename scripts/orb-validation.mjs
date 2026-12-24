import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { relative } from 'node:path';

import { planValidationSafely } from '../packages/host-agent/src/validation/impact.mjs';

function capture(binary, args) {
  return execFileSync(binary, args, {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
}

function git(args) {
  return capture('git', args);
}

function changedPaths(base) {
  return [
    ...new Set(
      [
        ...git(['diff', '--name-only', '--no-renames', '-z', base, '--']).split('\0'),
        ...git(['ls-files', '--others', '--exclude-standard', '-z']).split('\0'),
      ].filter(Boolean),
    ),
  ];
}

function inventory(root) {
  const output = capture('pnpm', ['-r', 'list', '--depth', '-1', '--json']);

  return JSON.parse(output)
    .filter((item) => item.path !== root)
    .map((item) => ({
      directory: relative(root, item.path),
      manifest: JSON.parse(readFileSync(item.path + '/package.json', 'utf8')),
    }));
}

function execute(args) {
  const start = Date.now();

  console.log('=== ORB | VALIDATION | ' + args.join(' ') + ' ===');

  const result = spawnSync('pnpm', args, {
    stdio: 'inherit',
    env: {
      ...process.env,
      CI: '1',
    },
  });

  if (result.error || result.status !== 0) {
    throw new Error('VALIDATION_GATE_FAILED');
  }

  console.log('PASS: duration_ms=' + (Date.now() - start));
}

function executeSelected(plan) {
  for (const item of plan.packages) {
    for (const script of item.scripts) {
      execute(['--filter', item.name, 'run', script]);
    }
  }
}

const profile = process.argv[2] ?? 'affected';
const base = process.argv[3] ?? 'HEAD';
const apply = process.argv.includes('--execute');

if (!['fast', 'affected', 'release'].includes(profile)) {
  throw new Error('INVALID_VALIDATION_PROFILE');
}

const root = git(['rev-parse', '--show-toplevel']).trim();

process.chdir(root);

const changedFiles = changedPaths(base);

let plan;

try {
  plan = planValidationSafely({
    profile,
    packages: inventory(root),
    changedFiles,
  });
} catch {
  plan = {
    profile,
    mode: 'full',
    requiresRootValidation: true,
    reasons: ['workspace-inventory-unavailable'],
    packages: [],
  };
}

console.log(
  JSON.stringify(
    {
      base,
      changedFiles,
      advisory: true,
      ...plan,
    },
    null,
    2,
  ),
);

if (apply) {
  if (plan.requiresRootValidation) {
    throw new Error('ROOT_VALIDATION_REQUIRED: use repository release gates');
  }

  executeSelected(plan);

  console.log('PASS: selected development gates; ' + 'not a release validation receipt');
}
