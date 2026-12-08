import test from 'node:test';
import assert from 'node:assert/strict';
import { checkTerminalEnv } from './terminal-cli-env.mjs';
import { runTerminalCli } from './terminal-secret-cli.mjs';

const token = 'TERMINAL_CLOUDFLARE_API_TOKEN';
test('missing variables are named, never their values', async () => {
  const result = await runTerminalCli(['--dry-run'], {}, {});
  assert.equal(result.stage, 'environment');
  assert.deepEqual(result.missing, [
    "TERMINAL_INFISICAL_PROJECT_ID",
    "TERMINAL_INFISICAL_CLIENT_ID",
    "TERMINAL_INFISICAL_CLIENT_SECRET",
    token,
  ]);
  assert.deepEqual(result.invalid, []);
});
test('invalid project and multiline credentials are sanitized', () => {
  const result = checkTerminalEnv(
    {
      TERMINAL_INFISICAL_PROJECT_ID: "bad-value",
      TERMINAL_INFISICAL_CLIENT_ID: "client",
      TERMINAL_INFISICAL_CLIENT_SECRET: "private\nvalue",
      [token]: "token",
    },
    token,
  );
  assert.deepEqual(result.invalid, [
    "TERMINAL_INFISICAL_PROJECT_ID",
    "TERMINAL_INFISICAL_CLIENT_SECRET",
  ]);
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.ok(!JSON.stringify(result).includes('bad-value'));
});
test("valid environment accepted separately for each operator role", () => {
  const base = {
    TERMINAL_INFISICAL_PROJECT_ID: "12345678-1234-1234-1234-123456789abc",
    TERMINAL_INFISICAL_CLIENT_ID: "client",
    TERMINAL_INFISICAL_CLIENT_SECRET: "secret",
  };
  for (const key of [
    token,
    "TERMINAL_EDGE_API_TOKEN",
    "TERMINAL_WORKER_API_TOKEN",
  ])
    assert.equal(checkTerminalEnv({ ...base, [key]: "token" }, key), null);
});
