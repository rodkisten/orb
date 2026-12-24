import assert from 'node:assert/strict';
import test from 'node:test';

import { validateHostExecArgv } from '../src/exec-policy.mjs';

test('development formatting and linting', () => {
  const commands = [
    ['oxfmt'],
    ['oxfmt', '.'],
    ['oxfmt', '--check', '.'],
    ['oxlint'],
    ['oxlint', '--fix', '.'],
    ['oxlint', '--type-aware', '.'],
    ['eslint', '--fix', 'src'],
    ['prettier', '--write', 'src'],
    ['tsc', '--noEmit'],
    ['tsc', '--build'],
    ['vitest', 'run', '--coverage'],
    ['vitest', 'run', '--maxWorkers', '2'],
    ['pnpm', 'lint'],
    ['pnpm', 'format'],
    ['pnpm', 'run', 'typecheck'],
    ['npm', 'run', 'lint'],
  ];

  for (const argv of commands) {
    assert.equal(validateHostExecArgv(argv), true, JSON.stringify(argv));
  }
});

test('preserves administrative restrictions', () => {
  const commands = [
    ['sudo', 'ls'],
    ['bash', '-c', 'id'],
    ['node', '-e', 'process.exit()'],
    ['git', 'push', 'origin', 'main'],
    ['find', '.', '-delete'],
    ['cat', '/etc/passwd'],
    ['env', 'bash'],
  ];

  for (const argv of commands) {
    assert.equal(validateHostExecArgv(argv), false, JSON.stringify(argv));
  }
});
