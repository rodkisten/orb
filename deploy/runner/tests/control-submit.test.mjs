import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

const source = readFileSync(
  new URL('../control.sh', import.meta.url),
  'utf8',
);

const submit = source.match(
  /^  submit\)\n([\s\S]*?)^    ;;/m,
)?.[1];

assert.ok(submit, 'Missing submit implementation');

const repository = 'rodkisten/orb';
const sha = 'a'.repeat(40);

function invoke(task, args = []) {
  const script = `
    set -euo pipefail
    node="$1"
    shift
    base=http://localhost
    request() {
      while [[ $# -gt 0 ]]; do
        if [[ "$1" == --data ]]; then
          printf '%s' "$2"
          return
        fi
        shift
      done
      return 1
    }
    ${submit}
  `;

  const result = spawnSync(
    '/usr/bin/bash',
    [
      '-c',
      script,
      'orb-test',
      process.execPath,
      'submit',
      repository,
      sha,
      task,
      ...args,
    ],
    { encoding: 'utf8' },
  );

  assert.equal(result.status, 0, result.stderr);

  return JSON.parse(result.stdout);
}

test('legacy submissions retain their payload', () => {
  assert.deepEqual(invoke('typecheck'), {
    repository,
    sha,
    task: 'typecheck',
  });
});

test('developer commands preserve workspace arguments', () => {
  const args = [
    'pnpm',
    '--filter',
    '@orb/api',
    'typecheck',
  ];

  assert.deepEqual(invoke('dev-exec', args), {
    repository,
    sha,
    task: 'dev-exec',
    args,
  });
});

test('JSON serialization preserves special characters', () => {
  const args = [
    'node',
    '-e',
    'console.log("hello world")',
    'a\\b',
    'line\nbreak',
    '',
    '--',
  ];

  assert.deepEqual(invoke('dev-exec', args).args, args);
});

test('custom script arguments remain separate tokens', () => {
  const args = [
    'pnpm',
    'run',
    'custom:script',
    '--',
    '--mode',
    'production',
  ];

  assert.deepEqual(invoke('dev-exec', args).args, args);
});
