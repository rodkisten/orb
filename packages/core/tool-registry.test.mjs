import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerTools, toolGroups } from './tool-registry.ts';

test('registers every tool group once in canonical order', () => {
  const calls = [];
  const server = {};
  const env = {};
  const registry = Object.fromEntries(
    toolGroups.map((group) => [
      group,
      (actualServer, actualEnv) => {
        assert.equal(actualServer, server);
        assert.equal(actualEnv, env);
        calls.push(group);
      },
    ]),
  );
  registerTools(server, env, registry);
  assert.equal(new Set(toolGroups).size, 13);
  assert.deepEqual(calls, [...toolGroups]);
});
