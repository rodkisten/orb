import test from 'node:test';
import assert from 'node:assert/strict';
import { affects, resolveScope } from './deploy-scope.mjs';
test('API changes do not deploy web or host', () => {
  assert.deepEqual(
    resolveScope({
      message: '[deploy]',
      changed: (c) => affects(c, 'apps/api/src/index.ts'),
    }),
    ['api'],
  );
});
test('shared workflow core affects both consumers', () => {
  assert.deepEqual(
    resolveScope({
      message: '[deploy]',
      changed: (c) => affects(c, 'packages/workflow-core/src/index.ts'),
    }),
    ['api', 'web'],
  );
});
test('host only and explicit targets', () => {
  assert.deepEqual(
    resolveScope({
      message: '[deploy]',
      changed: (c) => affects(c, 'apps/host-agent/src/git-sync.mjs'),
    }),
    ['host'],
  );
  assert.deepEqual(resolveScope({ message: '[deploy:web]', changed: () => true }), ['web']);
});
test('documentation does not trigger deployments', () => {
  assert.deepEqual(
    resolveScope({
      message: '[deploy]',
      changed: (c) => affects(c, 'apps/api/README.md'),
    }),
    [],
  );
});

test('relocated runtime paths preserve deployment scope', () => {
  const cases = [
    ['apps/host-agent/src/git-sync.mjs', ['host']],
    ['packages/host-agent/src/git-sync.mjs', ['host']],
    ['apps/host-agent/src/exec-policy.mjs', ['api', 'host']],
    ['packages/host-agent/src/exec-policy.mjs', ['api', 'host']],
    ['packages/runner-core/src/index.mjs', ['host']],
    ['apps/vps/src/index.ts', ['host']],
    ['vps/src/index.ts', ['host']],
    ['tooling/scripts/api-deploy.mjs', ['api']],
    ['tooling/scripts/github-app-preflight.mjs', ['api']],
    ['tooling/scripts/deploy-scope.mjs', ['api', 'web', 'host']],
    ['scripts/deploy-scope.mjs', ['api', 'web', 'host']],
    ['tooling/scripts/deploy-scope.test.mjs', []],
    ['apps/host-agent/tests/runtime.test.mjs', []],
  ];

  for (const [path, expected] of cases) {
    assert.deepEqual(
      resolveScope({
        message: '[deploy]',
        changed: (component) => affects(component, path),
      }),
      expected,
      path,
    );
  }
});
