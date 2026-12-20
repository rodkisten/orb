import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  candidateQualityGate,
  clearCandidatePolicyCache,
  verifyGateProof,
} from '../src/mcp/quality-gate-runtime.ts';

const sha = 'a'.repeat(40),
  repo = 'rodkisten/orb';
const id = '11111111-1111-4111-8111-111111111111';
const jobs = [{ name: 'test', task: 'test', id }];
const proof = (overrides = {}) => ({
  id,
  repository: repo,
  sha,
  task: 'test',
  state: 'succeeded',
  result: { status: 'succeeded', exitCode: 0, cleanupConfirmed: true },
  ...overrides,
});

test('verify running, failed, successful, and failed-result states', () => {
  assert.equal(verifyGateProof(jobs, [proof()], repo, sha), 'passed');
  assert.equal(
    verifyGateProof(jobs, [proof({ state: 'running', result: null })], repo, sha),
    'pending',
  );
  assert.equal(verifyGateProof(jobs, [proof({ state: 'failed' })], repo, sha), 'failed');
  assert.equal(
    verifyGateProof(jobs, [proof({ result: { status: 'succeeded', exitCode: 0 } })], repo, sha),
    'failed',
  );
  assert.equal(
    verifyGateProof(
      jobs,
      [
        proof({
          result: { status: 'succeeded', exitCode: 0, cleanupConfirmed: false },
        }),
      ],
      repo,
      sha,
    ),
    'failed',
  );
  assert.equal(
    verifyGateProof(jobs, [proof({ result: { status: 'failed', exitCode: 1 } })], repo, sha),
    'failed',
  );
});

test('reject cross-SHA, cross-repository, wrong task and wrong job ID proofs', () => {
  for (const patch of [
    { sha: 'b'.repeat(40) },
    { task: 'build' },
    { repository: 'other/repo' },
    { id: '22222222-2222-4222-8222-222222222222' },
  ])
    assert.throws(() => verifyGateProof(jobs, [proof(patch)], repo, sha), /PROOF_MISMATCH/);
  assert.throws(() => verifyGateProof(jobs, [], repo, sha), /PROOF_MISMATCH/);
});

const api = (config) => async (path) => {
  if (path.startsWith('/git/commits/')) return { tree: { sha } };
  if (path.startsWith('/git/trees/'))
    return {
      tree: config === null ? [] : [{ path: '.orb.yml', mode: '100644', type: 'blob', sha }],
    };
  return { encoding: 'base64', size: config.length, content: btoa(config) };
};

/**
 * `.orb.yml` content is resolved from a commit and memoized per
 * `(repository, sha)`. A commit's tree never changes, so two different bodies
 * for one SHA cannot happen in production; this helper keeps scenarios that
 * reuse `sha` from inheriting each other's entry.
 */
const freshPolicy = () => clearCandidatePolicyCache();

test('repo without .orb.yml keeps its original commit path', async () => {
  freshPolicy();
  const gate = await candidateQualityGate({
    api: api(null),
    runner: {},
    repository: repo,
    sha,
    changedPaths: ['index.ts'],
  });
  assert.equal(gate.state, 'unconfigured');
});

test('configured candidate requires operation ID before queueing jobs', async () => {
  freshPolicy();
  await assert.rejects(
    candidateQualityGate({
      api: api('version: 1\nextends: orb:typescript/pnpm\n'),
      runner: {},
      repository: repo,
      sha,
      changedPaths: ['index.ts'],
    }),
    /OPERATION_ID_REQUIRED/,
  );
});

test('existing policy cannot be removed or weakened through a batch commit', async () => {
  freshPolicy();
  const parentSha = 'b'.repeat(40);
  const config = 'version: 1\nextends: orb:typescript/pnpm\n';
  const read = async (path) => {
    if (path.startsWith('/git/commits/'))
      return { tree: { sha: path.endsWith(parentSha) ? parentSha : sha } };
    if (path.startsWith('/git/trees/'))
      return {
        tree: path.endsWith(parentSha)
          ? [{ path: '.orb.yml', mode: '100644', type: 'blob', sha: parentSha }]
          : [],
      };
    return { encoding: 'base64', size: config.length, content: btoa(config) };
  };
  await assert.rejects(
    candidateQualityGate({
      api: read,
      runner: {},
      repository: repo,
      sha,
      parentSha,
      changedPaths: ['src/main.ts'],
    }),
    /POLICY_CHANGE_REQUIRES_ADMIN/,
  );
});

test('invalid candidate config blocks publication', async () => {
  freshPolicy();
  await assert.rejects(
    candidateQualityGate({
      api: api('version: 1\nunknown: true\n'),
      runner: {},
      repository: repo,
      sha,
      changedPaths: ['.orb.yml'],
    }),
    /ORB_QUALITY_GATE_INVALID_CONFIG/,
  );
});

test('enqueues once, persists proof, and resumes only the same SHA', async () => {
  const previousFetch = globalThis.fetch;
  let currentState = 'running',
    queued = 0,
    reads = 0,
    failWrite = true;
  const submittedKeys = new Set();
  const row = { current: null };
  const id = '33333333-3333-4333-8333-333333333333';
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => row.current,
            run: async () => {
              if (failWrite) {
                failWrite = false;
                throw new Error('D1 write interrupted');
              }
              if (sql.startsWith('INSERT') && !row.current)
                row.current = {
                  digest: args[1],
                  commit_sha: args[2],
                  jobs_json: args[3],
                };
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (path === '/jobs/idempotent' && options.method === 'POST') {
      queued++;
      const { idempotencyKey, ...requested } = JSON.parse(options.body);
      assert.match(idempotencyKey, /^[a-f0-9]{64}$/);
      submittedKeys.add(idempotencyKey);
      assert.deepEqual(requested, { repository: repo, sha, task: 'test' });
      return new Response(JSON.stringify({ id }), { status: 202 });
    }
    assert.equal(path, '/jobs/' + id);
    reads++;
    if (reads === 3) currentState = 'succeeded';
    return new Response(
      JSON.stringify({
        id,
        repository: repo,
        sha,
        task: 'test',
        state: currentState,
        result:
          currentState === 'succeeded'
            ? { status: 'succeeded', exitCode: 0, cleanupConfirmed: true }
            : null,
      }),
      { status: 200 },
    );
  };
  const config = [
    'version: 1',
    'hooks:',
    '  pre-commit:',
    '    checks:',
    '      test:',
    '        task: test',
  ].join('\n');
  freshPolicy();
  const input = {
    api: api(config),
    runner: {
      ORB_RUNNER_URL: 'https://runner.example.test',
      ORB_RUNNER_TOKEN: 'a'.repeat(32),
    },
    db,
    repository: repo,
    sha,
    changedPaths: ['src/main.ts'],
    operationKey: 'repo:branch:stable',
    digest: 'digest',
  };
  try {
    await assert.rejects(candidateQualityGate(input), /D1 write interrupted/);
    assert.equal((await candidateQualityGate(input)).state, 'pending');
    assert.equal(queued, 2);
    assert.equal(submittedKeys.size, 1);
    assert.equal((await candidateQualityGate({ ...input, pollBudgetMs: 2500 })).state, 'passed');
    assert.equal(reads, 3);
    assert.equal(queued, 2);
    await assert.rejects(
      candidateQualityGate({ ...input, sha: 'b'.repeat(40) }),
      /ORB_QUALITY_GATE_STALE_PROOF/,
    );
  } finally {
    globalThis.fetch = previousFetch;
  }
});
