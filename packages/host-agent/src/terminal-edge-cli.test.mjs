import test from "node:test";
import assert from "node:assert/strict";
import {
  activateTerminalEdge,
  runEdgeCli,
  terminalEdgeApi,
} from "./terminal-edge-cli.mjs";
import { planAccess, planDns } from "./terminal-edge-plan.mjs";
const mockEnv = {
  TERMINAL_INFISICAL_PROJECT_ID: "12345678-1234-1234-1234-123456789abc",
  TERMINAL_INFISICAL_CLIENT_ID: "test-client",
  TERMINAL_INFISICAL_CLIENT_SECRET: "test-secret",
  TERMINAL_EDGE_API_TOKEN: "test-token",
};
const id = "12345678-1234-1234-1234-123456789abc";
const appId = "87654321-4321-4321-4321-abcdef123456";
const aud = "a".repeat(64);
const hmac = "b".repeat(64);
function fixture() {
  const writes = [],
    state = { apps: [], policies: [], dns: [], version: 3 };
  const route = (hostname, port, tag) => ({
    hostname,
    service: "http://127.0.0.1:" + port,
    originRequest: {
      access: {
        required: true,
        teamName: "photointel",
        audTag: [tag.repeat(64)],
      },
    },
  });
  state.config = {
    ingress: [
      route("host.orb.migos.club", 8790, "c"),
      route("browser.orb.migos.club", 6080, "d"),
      { service: "http_status:404" },
    ],
    "warp-routing": { enabled: false },
  };
  const app = { ...planAccess(id).application, id: appId, aud };
  const token = {
    id,
    name: "manage-to-terminal-gateway",
    client_id: "client",
    enabled: true,
    expires_at: new Date(Date.now() + 86400000).toISOString(),
  };
  const edge = {
    tokens: async () => [token],
    apps: async () => structuredClone(state.apps),
    policies: async () => structuredClone(state.policies),
    tunnel: async () =>
      structuredClone({ version: state.version, config: state.config }),
    dns: async () => structuredClone(state.dns),
    createApp: async () => {
      writes.push("app");
      state.apps.push(app);
      return app;
    },
    createPolicy: async () => {
      writes.push("policy");
      state.policies.push(planAccess(id).policy);
    },
    putTunnel: async (config) => {
      writes.push("tunnel");
      state.config = structuredClone(config);
      state.version++;
    },
    createDns: async () => {
      writes.push("dns");
      state.dns.push(planDns([]));
    },
  };
  const vault = {
    verifyScope: async () => {},
    readFixed: async () => ({
      MANAGE_TERMINAL_GATEWAY_SECRET: hmac,
      MANAGE_TERMINAL_ACCESS_CLIENT_ID: "client",
      MANAGE_TERMINAL_ACCESS_CLIENT_SECRET: "secret",
    }),
  };
  return {
    state,
    writes,
    token,
    app,
    edge,
    vault,
    readSecret: async () => hmac,
    probe: async () => true,
  };
}
test("dry run is read-only and reports the revision", async () => {
  const f = fixture();
  const r = await activateTerminalEdge(f);
  assert.equal(r.ok, true);
  assert.equal(r.tunnelVersion, 3);
  assert.deepEqual(f.writes, []);
});
test("apply verifies each gate and preserves both prior routes before DNS", async () => {
  const f = fixture(),
    original = structuredClone(f.state.config);
  const r = await activateTerminalEdge({
    ...f,
    dryRun: false,
    expectedVersion: 3,
  });
  assert.equal(r.ok, true);
  assert.deepEqual(f.writes, ["app", "policy", "tunnel", "dns"]);
  assert.deepEqual(
    f.state.config.ingress.slice(0, 2),
    original.ingress.slice(0, 2),
  );
  assert.deepEqual(f.state.config.ingress.at(-1), original.ingress.at(-1));
  assert.equal(f.state.config.ingress[2].originRequest.access.required, true);
});
test("missing credentials, wrong token, overlapping paths and changed revisions block writes", async () => {
  for (const change of [
    (f) => {
      f.readSecret = async () => "e".repeat(64);
    },
    (f) => {
      f.probe = async () => false;
    },
    (f) => {
      f.token.client_id = "wrong";
    },
    (f) => {
      f.token.enabled = false;
    },
    (f) => {
      f.state.apps.push({ type: "self_hosted", domain: "*.migos.club/foo" });
    },
    (f) => {
      f.state.apps.push({
        type: "self_hosted",
        domain: "terminal.migos.club/health",
      });
    },
    (f) => {
      f.state.dns.push(planDns([]));
    },
    (f) => {
      f.state.version++;
    },
  ]) {
    const f = fixture();
    change(f);
    const r = await activateTerminalEdge({
      ...f,
      dryRun: false,
      expectedVersion: 3,
    });
    assert.equal(r.ok, false);
    assert.deepEqual(f.writes, []);
  }
});
test("partial application path, additional policy and revision races stop DNS", async () => {
  for (const change of [
    (f) => {
      f.app.domain = "terminal.migos.club/health";
    },
    (f) => {
      const orig = f.edge.createPolicy;
      f.edge.createPolicy = async () => {
        await orig();
        f.state.policies.push({ decision: "bypass" });
      };
    },
    (f) => {
      const orig = f.edge.createPolicy;
      f.edge.createPolicy = async () => {
        await orig();
        f.state.version++;
      };
    },
    (f) => {
      const orig = f.edge.putTunnel;
      f.edge.putTunnel = async (c) => {
        await orig(c);
        f.state.config.ingress[2].originRequest.access.required = false;
      };
    },
  ]) {
    const f = fixture();
    change(f);
    const r = await activateTerminalEdge({
      ...f,
      dryRun: false,
      expectedVersion: 3,
    });
    assert.equal(r.ok, false);
    assert.equal(r.reconciliationRequired, true);
    assert.equal(f.writes.includes("dns"), false);
  }
});
test("ambiguous mutations are not retried and retain the lock", async () => {
  const f = fixture();
  let acquired = 0,
    released = 0;
  f.edge.createApp = async () => {
    f.writes.push("app");
    throw new Error("secret upstream detail");
  };
  const r = await runEdgeCli(["--apply", "3"], mockEnv, {
    terminalVault: () => f.vault,
    terminalEdgeApi: () => f.edge,
    readHmac: f.readSecret,
    probe: f.probe,
    acquire: async () => {
      acquired++;
    },
    release: async () => {
      released++;
    },
  });
  assert.deepEqual(r, {
    ok: false,
    stage: "access-app",
    reconciliationRequired: true,
    lockRetained: true,
  });
  assert.equal(acquired, 1);
  assert.equal(released, 0);
  assert.deepEqual(f.writes, ["app"]);
});
test("API adapter rejects incomplete inventory without leaking response", async () => {
  const api = terminalEdgeApi({
    apiToken: "fake",
    fetcher: async (url, options) => {
      assert.equal(options.redirect, "error");
      assert.match(url, /access\/apps\?/);
      return new Response(
        JSON.stringify({
          success: true,
          result: [],
          result_info: { page: 1, total_pages: 2, total_count: 100 },
        }),
      );
    },
  });
  await assert.rejects(api.apps(), /Incomplete edge inventory/);
});
test("HTTP adapter uses fixed endpoints and verified body", async () => {
  const calls = [];
  const api = terminalEdgeApi({
    apiToken: "fake",
    fetcher: async (url, options) => {
      calls.push([
        url,
        options.method,
        options.body && JSON.parse(options.body),
      ]);
      return new Response(
        JSON.stringify({ success: true, result: { id: appId, aud } }),
        {
          status: 201,
        },
      );
    },
  });
  await api.createApp(id);
  await api.createPolicy(appId, id);
  await api.createDns();
  assert.deepEqual(
    calls.map((x) => x[1]),
    ["POST", "POST", "POST"],
  );
  assert.deepEqual(calls[0][2], planAccess(id).application);
  assert.deepEqual(calls[1][2], planAccess(id).policy);
  assert.deepEqual(calls[2][2], planDns([]));
});
