import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const workflow = readFileSync(
  new URL('../../.github/workflows/ci.yml', import.meta.url),
  'utf8',
);

const start = workflow.indexOf(
  '      - name: Resolve verification matrix',
);
const end = workflow.indexOf('\n  lint:', start);

assert.ok(start >= 0 && end > start);

const block = workflow.slice(start, end);
const runStart = block.indexOf('        run: |\n');

assert.ok(runStart >= 0);

const script = block
  .slice(runStart + '        run: |\n'.length)
  .split('\n')
  .map((line) => line.replace(/^ {10}/, ''))
  .join('\n');

const all = ['api', 'web', 'workspace', 'parser'];

function execute(overrides = {}) {
  const directory = mkdtempSync(
    join(tmpdir(), 'orb-ci-planner-'),
  );

  try {
    const output = join(directory, 'output');
    const result = spawnSync(
      'bash',
      ['-Eeuo', 'pipefail', '-c', script],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          BASH_ENV: '',
          GITHUB_OUTPUT: output,
          REQUESTED: all.join(','),
          MATCHES: '["api"]',
          FILTERED: 'true',
          PATH_FILTER_OUTCOME: 'success',
          ...overrides,
        },
      },
    );

    assert.equal(
      result.status,
      0,
      result.stderr || result.stdout,
    );

    const lines = readFileSync(output, 'utf8').split('\n');
    const targets = lines.find(
      (line) => line.startsWith('targets='),
    );

    return JSON.parse(targets.slice('targets='.length));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('successful filtering preserves targeted verification', () => {
  assert.deepEqual(execute(), ['api', 'workspace']);
});

test('empty changes still verify workspace', () => {
  assert.deepEqual(
    execute({ MATCHES: '[]' }),
    ['workspace'],
  );
});

test('truncated comparison verifies all targets', () => {
  assert.deepEqual(
    execute({
      PATH_FILTER_OUTCOME: 'failure',
      FILTERED: 'false',
      MATCHES: '',
    }),
    all,
  );
});

test('partial filter output is never trusted after failure', () => {
  assert.deepEqual(
    execute({
      PATH_FILTER_OUTCOME: 'failure',
      MATCHES: '["api"]',
    }),
    all,
  );
});

test('malformed JSON verifies all targets', () => {
  assert.deepEqual(execute({ MATCHES: '{' }), all);
});

test('invalid output shape verifies all targets', () => {
  assert.deepEqual(
    execute({ MATCHES: '{"api":true}' }),
    all,
  );
});

test('invalid array members verify all targets', () => {
  assert.deepEqual(
    execute({ MATCHES: '[1,null]' }),
    all,
  );
});

test('explicit manual targets remain supported', () => {
  assert.deepEqual(
    execute({
      PATH_FILTER_OUTCOME: 'skipped',
      FILTERED: 'false',
      REQUESTED: 'web,workspace,parser',
    }),
    ['web', 'workspace', 'parser'],
  );
});

test('path filter failure does not terminate planning', () => {
  assert.match(
    workflow,
    /id: paths\n\s+continue-on-error: true/,
  );
});

test('unknown filter targets verify all targets', () => {
  assert.deepEqual(
    execute({ MATCHES: '["unknown"]' }),
    all,
  );
});
