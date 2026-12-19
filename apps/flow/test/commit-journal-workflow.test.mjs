import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCommitJournalWorkflow, assembleResult } from '../src/commit-journal-workflow.ts';
import { commitJournalInputSchema } from '../src/contracts.ts';
import { assertPublishedMatchesGate } from '../src/step-validators.ts';

const baseInput = {
  repository: 'rodkisten/orb',
  branch: 'main',
  expectedHeadSha: 'a'.repeat(40),
  message: 'commit',
  files: [{ path: 'README.md', content: 'hi' }],
};

// Minimal fake client that records task definitions and lets a test invoke the
// captured step functions. No engine involved.
function fakeClient() {
  const tasks = new Map();
  const workflow = {
    name: '',
    task(opts) {
      tasks.set(opts.name, opts);
      return { name: opts.name };
    },
  };
  return {
    tasks,
    workflow() {
      return workflow;
    },
  };
}

function ctx(overrides = {}) {
  return {
    abortController: new AbortController(),
    logger: { info() {} },
    parentOutput: async () => overrides.parent,
    ...overrides,
  };
}

test('gate rejects a candidate the quality gate did not pass', async () => {
  const client = fakeClient();
  const bridge = {
    gate: async () => ({
      commitSha: 'b'.repeat(40),
      passed: false,
      rebased: false,
      effectiveHeadSha: 'a'.repeat(40),
      formatSkipped: false,
      failureCode: 'QUALITY_GATE_FAILED',
    }),
    publish: async () => assert.fail('must not publish'),
    deploy: async () => assert.fail('must not deploy'),
  };
  const built = buildCommitJournalWorkflow(client, bridge);
  assert.equal(built.gate.name, 'gate');
  await assert.rejects(
    client.tasks.get('gate').fn(baseInput, ctx()),
    (error) => error.code === 'QUALITY_GATE_FAILED',
  );
});

test('publish runs only after a passed gate and must match its SHA', async () => {
  const client = fakeClient();
  let published = 0;
  const bridge = {
    gate: async () => ({
      commitSha: 'b'.repeat(40),
      passed: true,
      rebased: false,
      effectiveHeadSha: 'a'.repeat(40),
      formatSkipped: false,
    }),
    publish: async () => {
      published++;
      // Wrong SHA: must be rejected by assertPublishedMatchesGate.
      return { sha: 'c'.repeat(40), reachable: true };
    },
    deploy: async () => assert.fail('must not deploy'),
  };
  buildCommitJournalWorkflow(client, bridge);
  const gated = await client.tasks.get('gate').fn(baseInput, ctx());
  await assert.rejects(
    client.tasks.get('publish').fn(baseInput, ctx({ parent: gated })),
    (error) => error.code === 'PUBLISH_CANDIDATE_MISMATCH',
  );
  assert.equal(published, 1);
});

test('publish succeeds when the SHA matches the gate candidate', async () => {
  const client = fakeClient();
  const bridge = {
    gate: async () => ({
      commitSha: 'b'.repeat(40),
      passed: true,
      rebased: false,
      effectiveHeadSha: 'a'.repeat(40),
      formatSkipped: false,
    }),
    publish: async () => ({ sha: 'b'.repeat(40), reachable: true, url: 'https://x/y' }),
    deploy: async () => ({ confirmed: false, rollback: false }),
  };
  buildCommitJournalWorkflow(client, bridge);
  const gated = await client.tasks.get('gate').fn(baseInput, ctx());
  const result = await client.tasks.get('publish').fn(baseInput, ctx({ parent: gated }));
  assert.equal(result.sha, 'b'.repeat(40));
  assert.equal(result.reachable, true);
});

test('deploy is skipped when input.deploy is false', async () => {
  const client = fakeClient();
  const bridge = {
    gate: async () => assert.fail(),
    publish: async () => assert.fail(),
    deploy: async () => assert.fail('must not deploy'),
  };
  buildCommitJournalWorkflow(client, bridge);
  const published = { sha: 'b'.repeat(40), reachable: true };
  const out = await client.tasks
    .get('deploy')
    .fn({ ...baseInput, deploy: false }, ctx({ parent: published }));
  assert.deepEqual(out, { confirmed: false, rollback: false });
});

test('contract rejects unknown fields and invalid SHA', () => {
  assert.equal(commitJournalInputSchema.safeParse(baseInput).success, true);
  assert.equal(commitJournalInputSchema.safeParse({ ...baseInput, evil: 1 }).success, false);
  assert.equal(
    commitJournalInputSchema.safeParse({ ...baseInput, expectedHeadSha: 'xyz' }).success,
    false,
  );
});

test('assertPublishedMatchesGate enforces equality', () => {
  assert.doesNotThrow(() => assertPublishedMatchesGate('a', 'a'));
  assert.throws(() => assertPublishedMatchesGate('a', 'b'), /PUBLISH_CANDIDATE_MISMATCH/);
});

test('assembleResult composes a structured result', () => {
  const input = commitJournalInputSchema.parse({ ...baseInput, operationId: 'operation-123' });
  const result = assembleResult(
    input,
    { commitSha: 'b'.repeat(40) },
    { sha: 'b'.repeat(40), reachable: true, url: 'https://x/y' },
    { confirmed: true, deployedSha: 'b'.repeat(40) },
  );
  assert.equal(result.operationId, 'operation-123');
  assert.equal(result.published, true);
  assert.equal(result.deployed, true);
  assert.equal(result.deployedSha, 'b'.repeat(40));
});
