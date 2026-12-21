import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  candidateFormatGate,
  clearCandidatePolicyCache,
  readCandidatePolicy,
} from '../src/mcp/quality-gate-runtime.ts';

const sha = 'a'.repeat(40),
  parentSha = 'b'.repeat(40),
  repo = 'rodkisten/orb';
const id = '44444444-4444-4444-8444-444444444444';
const config = 'version: 1\nextends: orb:typescript/pnpm\n';
const api = async (path) => {
  const isParent = path.endsWith(parentSha);
  if (path.startsWith('/git/commits/'))
    return {
      tree: { sha: isParent ? parentSha : sha },
      parents: [{ sha: parentSha }],
    };
  if (path.startsWith('/git/trees/')) {
    if (path.endsWith('parent-src') || path.endsWith('candidate-src'))
      return {
        tree: [
          {
            path: 'main.ts',
            type: 'blob',
            mode: '100644',
            sha: path.endsWith('parent-src') ? 'old-source' : 'new-source',
          },
        ],
      };
    return {
      tree: [
        { path: '.orb.yml', type: 'blob', mode: '100644', sha: 'config' },
        {
          path: 'src',
          type: 'tree',
          mode: '040000',
          sha: isParent ? 'parent-src' : 'candidate-src',
        },
      ],
    };
  }
  const source = path.endsWith('old-source')
    ? 'const untouched = true;\nconst x=0\n'
    : path.endsWith('new-source')
      ? 'const untouched = true;\nconst x=1\n'
      : config;
  return { encoding: 'base64', size: source.length, content: btoa(source) };
};
const mockDb = () => {
  const rows = new Map();
  return {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => rows.get(args[0]) ?? null,
            run: async () => {
              if (sql.startsWith('INSERT')) {
                if (!rows.has(args[0]))
                  rows.set(args[0], {
                    digest: args[1],
                    commit_sha: args[2],
                    jobs_json: args[3],
                  });
              }
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  };
};
test('format gate schedules exactly once, returns scoped changes, and verifies cleanup', async () => {
  const oldFetch = globalThis.fetch;
  let state = 'running',
    submissions = 0,
    payload = JSON.stringify([
      {
        path: 'src/main.ts',
        content: 'const untouched = true;\nconst x = 1;\n',
      },
    ]);
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname;
    if (path === '/jobs/idempotent') {
      submissions++;
      const { idempotencyKey, ...requested } = JSON.parse(options.body);
      assert.match(idempotencyKey, /^[a-f0-9]{64}$/);
      assert.deepEqual(requested, {
        repository: repo,
        sha,
        task: 'format-diff',
      });
      return new Response(JSON.stringify({ id }), { status: 202 });
    }
    assert.equal(path, '/jobs/' + id);
    return new Response(
      JSON.stringify({
        id,
        repository: repo,
        sha,
        task: 'format-diff',
        state,
        result:
          state === 'succeeded'
            ? {
                status: 'succeeded',
                exitCode: 0,
                cleanupConfirmed: true,
                formatPayload: payload,
              }
            : null,
      }),
      { status: 200 },
    );
  };
  const input = {
    api,
    db: mockDb(),
    repository: repo,
    sha,
    parentSha,
    runner: {
      ORB_RUNNER_URL: 'https://runner.example.test',
      ORB_RUNNER_TOKEN: 'x'.repeat(32),
    },
    operationKey: 'stable-op',
    digest: 'digest',
    authorizedPaths: ['src/main.ts'],
  };
  try {
    assert.equal((await candidateFormatGate(input)).state, 'pending');
    assert.equal(submissions, 1);
    state = 'succeeded';
    const updated = await candidateFormatGate(input);
    assert.equal(updated.state, 'changes');
    assert.deepEqual(updated.changes, [
      {
        path: 'src/main.ts',
        content: 'const untouched = true;\nconst x = 1;\n',
      },
    ]);
    assert.equal(submissions, 1);
    payload = JSON.stringify([
      {
        path: 'src/main.ts',
        content: 'const untouched = false;\nconst x = 1;\n',
      },
    ]);
    const discarded = await candidateFormatGate(input);
    assert.equal(discarded.state, 'skipped');
    assert.deepEqual(discarded.changes, []);
    payload = JSON.stringify([{ path: 'src/other.ts', content: 'secret' }]);
    await assert.rejects(candidateFormatGate(input), /FORMAT_UNAUTHORIZED_PATH/);
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test('format gate fails closed when cleanup is unconfirmed', async () => {
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (_url, options) =>
    new Response(
      JSON.stringify(
        options.method === 'POST'
          ? { id }
          : {
              id,
              repository: repo,
              sha,
              task: 'format-diff',
              state: 'succeeded',
              result: {
                status: 'succeeded',
                exitCode: 0,
                cleanupConfirmed: false,
                formatPayload: '[]',
              },
            },
      ),
      { status: 200 },
    );
  try {
    const result = await candidateFormatGate({
      api,
      db: mockDb(),
      repository: repo,
      sha,
      parentSha,
      runner: {
        ORB_RUNNER_URL: 'https://runner.example.test',
        ORB_RUNNER_TOKEN: 'x'.repeat(32),
      },
      operationKey: 'stable-op',
      digest: 'digest',
      authorizedPaths: ['src/main.ts'],
    });
    assert.equal(result.state, 'failed');
  } finally {
    globalThis.fetch = oldFetch;
  }
});

test('rename-only candidates do not queue Prettier', async () => {
  const result = await candidateFormatGate({
    api,
    repository: repo,
    sha,
    parentSha,
    runner: {},
    authorizedPaths: ['old.ts', 'new.ts'],
    renameTargets: ['old.ts', 'new.ts'],
  });
  assert.equal(result.state, 'skipped');
});

test('policy changes fail before a formatter job can be submitted', async () => {
  clearCandidatePolicyCache();
  // A parent that already had `.orb.yml` may not change it without admin
  // approval. Serving the parent its own blob is the reachable shape: a
  // commit's tree is immutable, so only that SHA can resolve to that content.
  const parentConfig = 'version: 1\nextends: orb:typescript/pnpm\nallow: []\n';
  const read = async (path) => {
    if (path === '/git/commits/' + parentSha)
      return { tree: { sha: parentSha }, parents: [{ sha: parentSha }] };
    if (path === '/git/trees/' + parentSha)
      return {
        tree: [{ path: '.orb.yml', type: 'blob', mode: '100644', sha: 'parent-config' }],
        truncated: false,
      };
    if (path === '/git/blobs/parent-config')
      return { encoding: 'base64', size: parentConfig.length, content: btoa(parentConfig) };
    return api(path);
  };
  assert.equal(
    await readCandidatePolicy(read, repo, parentSha),
    parentConfig,
    'fixture sanity: the parent already carries its own configuration',
  );
  await assert.rejects(
    candidateFormatGate({
      api: read,
      repository: repo,
      sha,
      parentSha,
      runner: {},
      authorizedPaths: ['src/main.ts'],
    }),
    /POLICY_CHANGE_REQUIRES_ADMIN/,
  );
});
