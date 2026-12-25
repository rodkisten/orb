import assert from 'node:assert/strict';
import test from 'node:test';

import { validateHostExecArgv } from '../src/exec-policy.mjs';

test('supports direct development tools', () => {
  const commands = [
    ['oxlint', '--fix', '--format=json', '.'],
    ['oxfmt', '--check', '.'],
    ['oxfmt', '.'],
    ['tsgo', '--noEmit', '-p', 'tsconfig.json'],
    ['biome', 'check', '--write', '.'],
    ['vite', 'build', '--mode', 'production'],
    ['wrangler', 'types'],
    ['vitest', 'run', '--maxWorkers=2'],
    ['./node_modules/.bin/oxlint', '--fix', '.'],
    ['node_modules/.bin/oxfmt', '.'],
    ['apps/api/node_modules/.bin/tsc', '--noEmit'],
  ];

  for (const argv of commands) {
    assert.equal(validateHostExecArgv(argv), true, JSON.stringify(argv));
  }
});

test('supports package scripts and exec', () => {
  const commands = [
    ['pnpm', 'lint', '--fix'],
    ['pnpm', 'run', 'format', '--write'],
    ['pnpm', 'exec', 'oxlint', '--fix', '.'],
    ['pnpm', 'exec', 'oxfmt', '.'],
    ['npm', 'exec', '--', 'oxfmt', '.'],
    ['yarn', 'exec', 'tsc', '--noEmit'],
    ['pnpm', '-r', 'exec', 'oxlint', '.'],
    ['pnpm', '--filter', '@orb/host-agent', 'exec', 'tsc', '--noEmit'],
    ['npm', '--workspace', '@orb/host-agent', 'run', 'lint', '--', '--fix'],
    ['pnpm', '--filter=@orb/*', 'run', 'typecheck'],
  ];

  for (const argv of commands) {
    assert.equal(validateHostExecArgv(argv), true, JSON.stringify(argv));
  }
});

test('preserves explicit administrative restrictions', () => {
  const commands = [
    ['sudo', 'ls'],
    ['pnpm', 'exec', 'sudo', 'ls'],
    ['pnpm', 'exec', 'bash', '-c', 'id'],
    ['npm', 'exec', '--', 'sh', '-c', 'id'],
    ['pnpm', 'add', 'package'],
    ['npm', 'install', 'package'],
    ['pnpm', 'dlx', 'package'],
    ['git', 'push', 'origin', 'main'],
    ['oxfmt', '/etc/passwd'],
    ['oxlint', '../outside'],
    ['tsc', '--project=/etc/config.json'],
    ['../node_modules/.bin/oxfmt', '.'],
    ['./node_modules/.bin/unknown', '.'],
    ['wrangler', 'deploy'],
    ['wrangler', 'secret', 'list'],
  ];

  for (const argv of commands) {
    assert.equal(validateHostExecArgv(argv), false, JSON.stringify(argv));
  }
});

test('development policy cannot fall back to weaker validation', () => {
  const commands = [
    ['tsc', '--project=/etc/config.json'],
    ['tsc', '--project=../tsconfig.json'],
    ['tsc', '-p', '/etc/config.json'],
    ['tsc', '-p', '../tsconfig.json'],
    ['oxlint', '--config=/etc/config.json'],
    ['oxfmt', '../outside'],
    ['pnpm', 'exec', 'tsc', '--project=/etc/config.json'],
    ['npm', 'exec', '--', 'tsc', '-p', '/etc/config.json'],
    ['./node_modules/.bin/tsc', '--project=/etc/config.json'],
    ['pnpm', 'i', 'package'],
    ['pnpm', 'rm', 'package'],
    ['pnpm', 'up'],
    ['pnpm', 'uninstall', 'package'],
    ['pnpm', 'approve-builds'],
    ['yarn', 'upgrade-interactive'],
  ];

  for (const argv of commands) {
    assert.equal(validateHostExecArgv(argv), false, JSON.stringify(argv));
  }
});

test('reserved package manager commands cannot become scripts', () => {
  const commands = [
    ['yarn', 'upgrade-interactive'],
    ['yarn', 'upgrade'],
    ['yarn', 'add', 'package'],
    ['yarn', 'remove', 'package'],
    ['pnpm', 'upgrade-interactive'],
    ['pnpm', 'self-update'],
    ['pnpm', 'approve-builds'],
    ['pnpm', 'publish'],
    ['pnpm', '-r', 'update'],
    ['pnpm', '--filter', '@orb/api', 'add', 'package'],
    ['npm', 'ci'],
    ['npm', 'install', 'package'],
    ['npm', 'exec', '--', 'bash', '-c', 'id'],
  ];

  for (const argv of commands) {
    assert.equal(validateHostExecArgv(argv), false, JSON.stringify(argv));
  }
});
