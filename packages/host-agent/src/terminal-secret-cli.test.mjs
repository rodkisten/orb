import test from "node:test";
import assert from "node:assert/strict";
import { parseHmac, runTerminalCli } from "./terminal-secret-cli.mjs";
const mockEnv = {
  TERMINAL_INFISICAL_PROJECT_ID: "12345678-1234-1234-1234-123456789abc",
  TERMINAL_INFISICAL_CLIENT_ID: "test-client",
  TERMINAL_INFISICAL_CLIENT_SECRET: "test-secret",
  TERMINAL_CLOUDFLARE_API_TOKEN: "test-token",
};

const value = "a".repeat(64);
const line = "MANAGE_TERMINAL_GATEWAY_SECRET=";
test("parses only fixed HMAC assignment, never evaluates shell", () => {
  assert.equal(parseHmac("# comment\n" + line + value), value);
  assert.equal(parseHmac(line + '"' + value + '"'), value);
  for (const s of [
    line + "$(echo secret)",
    line + value + "\n" + line + value,
    line + "invalid",
  ])
    assert.throws(() => parseHmac(s));
});
function fixture({ fail = false } = {}) {
  const calls = [];
  return {
    calls,
    deps: {
      terminalVault: () => ({
        verifyScope: async () => {},
        readFixed: async () => ({}),
        createFixed: async () => calls.push("hmac"),
        createTokenPair: async () => {
          calls.push("persist");
          if (fail) throw new Error("sensitive");
        },
      }),
      terminalCloudflare: () => ({
        preflight: async () => calls.push("inventory"),
        createTerminalToken: async () => {
          calls.push("create");
          return { id: "id", clientId: "mock", clientSecret: "sensitive" };
        },
      }),
      readHmac: async () => value,
      acquire: async () => calls.push("lock"),
      release: async () => calls.push("unlock"),
    },
  };
}
test("default and explicit dry-run never write or lock", async () => {
  for (const args of [[], ["--dry-run"]]) {
    const { calls, deps } = fixture();
    assert.equal((await runTerminalCli(args, mockEnv, deps)).dryRun, true);
    assert.deepEqual(calls, ["inventory"]);
  }
});
test("apply locks and unlocks on success", async () => {
  const { calls, deps } = fixture();
  assert.equal((await runTerminalCli(["--apply"], mockEnv, deps)).ok, true);
  assert.deepEqual(calls, [
    "lock",
    "inventory",
    "hmac",
    "create",
    "persist",
    "unlock",
  ]);
});
test("uncertain apply retains lock and never exposes secrets", async () => {
  const { calls, deps } = fixture({ fail: true });
  const result = await runTerminalCli(["--apply"], mockEnv, deps);
  assert.equal(result.lockRetained, true);
  assert.equal(result.reconciliationRequired, true);
  assert.ok(!JSON.stringify(result).includes("sensitive"));
  assert.ok(!calls.includes("unlock"));
});
test("invalid args rejected before constructing adapters", async () => {
  assert.deepEqual(await runTerminalCli(["--apply", "secret"], {}, {}), {
    ok: false,
    stage: "arguments",
  });
});
