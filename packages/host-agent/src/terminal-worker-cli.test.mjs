import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorkerCli } from './terminal-worker-cli.mjs';
const mockEnv = {
  TERMINAL_INFISICAL_PROJECT_ID: "12345678-1234-1234-1234-123456789abc",
  TERMINAL_INFISICAL_CLIENT_ID: "test-client",
  TERMINAL_INFISICAL_CLIENT_SECRET: "test-secret",
  TERMINAL_WORKER_API_TOKEN: "test-token",
};
const id = "12345678-1234-1234-1234-123456789abc";
const hmac = "a".repeat(64);
function fixture({ fail = false } = {}) {
  const calls = [];
  const deps = {
    terminalVault: () => ({
      verifyScope: async () => {},
      readFixed: async () => ({
        MANAGE_TERMINAL_GATEWAY_SECRET: hmac,
        MANAGE_TERMINAL_ACCESS_CLIENT_ID: "id",
        MANAGE_TERMINAL_ACCESS_CLIENT_SECRET: "secret",
      }),
    }),
    terminalWorkerApi: () => ({
      inventory: async () => ({
        deploymentId: id,
        versionId: "old",
        present: [],
      }),
      apply: async () => {
        calls.push("write");
        if (fail) throw new Error("secret");
        return {
          previous: { deploymentId: id },
          current: { deploymentId: "new" },
        };
      },
    }),
    readHmac: async () => hmac,
    readTargets: async () => [
      {
        id: "kvm4",
        host: "127.0.0.1",
        port: 22,
        username: "rod",
        hostKeySha256: "SHA256:" + "A".repeat(43),
      },
    ],
    probe: async () => {
      calls.push("probe");
      return true;
    },
    smoke: async () => {
      calls.push("smoke");
      return true;
    },
    acquire: async () => calls.push("lock"),
    release: async () => calls.push("unlock"),
  };
  return { calls, deps };
}
test("CLI defaults to read-only health and deployment plan", async () => {
  const { calls, deps } = fixture();
  assert.equal((await runWorkerCli([], mockEnv, deps)).dryRun, true);
  assert.deepEqual(calls, ["probe"]);
});
test("apply demands explicit reviewed deployment ID", async () => {
  const { calls, deps } = fixture();
  assert.equal(
    (await runWorkerCli(["--apply"], mockEnv, deps)).stage,
    "arguments",
  );
  assert.deepEqual(calls, []);
  assert.equal((await runWorkerCli(["--apply", id], mockEnv, deps)).ok, true);
  assert.deepEqual(calls, ["lock", "probe", "smoke", "write", "unlock"]);
});
test("uncertain write retains lock without leaking data", async () => {
  const { calls, deps } = fixture({ fail: true });
  const result = await runWorkerCli(["--apply", id], mockEnv, deps);
  assert.equal(result.lockRetained, true);
  assert.equal(result.reconciliationRequired, true);
  assert.ok(!JSON.stringify(result).includes("secret"));
  assert.deepEqual(calls, ["lock", "probe", "smoke", "write"]);
});
