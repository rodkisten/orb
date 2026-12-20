import test from "node:test";
import assert from "node:assert/strict";
import { provisionTerminal } from "./terminal-secret-plan.mjs";

const H = "MANAGE_TERMINAL_GATEWAY_SECRET";
const I = "MANAGE_TERMINAL_ACCESS_CLIENT_ID";
const S = "MANAGE_TERMINAL_ACCESS_CLIENT_SECRET";
const hmac = "a".repeat(64);
function fixture(existing = {}) {
  const calls = [];
  const options = {
    vault: {
      verifyScope: async () => calls.push("scope"),
      readFixed: async () => existing,
      createFixed: async () => calls.push("import"),
      createTokenPair: async () => calls.push("persist"),
    },
    cloudflare: {
      preflight: async () => {},
      createTerminalToken: async () => {
        calls.push("create");
        return {
          id: "token-id",
          clientId: "fixture-id",
          clientSecret: "fixture-secret",
        };
      },
      revokeTerminalToken: async () => calls.push("revoke"),
    },
    readHmac: async () => hmac,
    dryRun: false,
  };
  return { options, calls };
}
test("dry run never writes", async () => {
  const { options, calls } = fixture();
  assert.deepEqual(await provisionTerminal({ ...options, dryRun: true }), {
    ok: true,
    dryRun: true,
    actions: ["import-hmac", "create-service-token", "persist-token-pair"],
  });
  assert.deepEqual(calls, ["scope"]);
});
test("imports and persists in order", async () => {
  const { options, calls } = fixture();
  assert.deepEqual(await provisionTerminal(options), {
    ok: true,
    reused: false,
  });
  assert.deepEqual(calls, ["scope", "import", "create", "persist"]);
});
test("reuses complete credentials", async () => {
  const { options, calls } = fixture({ [H]: hmac, [I]: "id", [S]: "secret" });
  assert.deepEqual(await provisionTerminal(options), {
    ok: true,
    reused: true,
  });
  assert.deepEqual(calls, ["scope"]);
});
test("rejects conflicting HMAC", async () => {
  const { options, calls } = fixture({ [H]: "b".repeat(64) });
  assert.equal((await provisionTerminal(options)).reason, "hmac-conflict");
  assert.deepEqual(calls, ["scope"]);
});
test("rejects partial pair", async () => {
  const { options, calls } = fixture({ [I]: "id" });
  assert.equal((await provisionTerminal(options)).reason, "partial-token");
  assert.deepEqual(calls, ["scope"]);
});
test("revokes malformed token response", async () => {
  const { options, calls } = fixture();
  options.cloudflare.createTerminalToken = async () => ({ id: "token-id" });
  assert.equal((await provisionTerminal(options)).revoked, true);
  assert.ok(calls.includes("revoke"));
});
test("uncertain persistence requires reconciliation without revocation", async () => {
  const { options, calls } = fixture();
  options.vault.createTokenPair = async () => {
    throw new Error("fixture-secret");
  };
  const result = await provisionTerminal(options);
  assert.deepEqual(result, {
    ok: false,
    stage: "persist-token",
    reconciliationRequired: true,
    tokenId: "token-id",
  });
  assert.ok(!calls.includes("revoke"));
  assert.ok(!JSON.stringify(result).includes("fixture-secret"));
});
test("scope failure prevents writes and sanitizes errors", async () => {
  const { options, calls } = fixture();
  options.vault.verifyScope = async () => {
    throw new Error("fixture-secret");
  };
  assert.deepEqual(await provisionTerminal(options), {
    ok: false,
    stage: "vault-scope",
  });
  assert.deepEqual(calls, []);
});
test("dry run rejects inconsistent Cloudflare inventory before writes", async () => {
  const { options, calls } = fixture();
  options.cloudflare.preflight = async () => {
    throw new Error("inventory");
  };
  assert.deepEqual(await provisionTerminal({ ...options, dryRun: true }), {
    ok: false,
    stage: "token-inventory",
  });
  assert.deepEqual(calls, ["scope"]);
});
test("unknown creation outcome requires reconciliation", async () => {
  const { options } = fixture();
  options.cloudflare.createTerminalToken = async () => {
    throw new Error("lost response");
  };
  assert.deepEqual(await provisionTerminal(options), {
    ok: false,
    stage: "create-token",
    reconciliationRequired: true,
  });
});
