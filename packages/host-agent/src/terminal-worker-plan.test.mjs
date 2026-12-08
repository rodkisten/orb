import test from 'node:test';
import assert from 'node:assert/strict';
import {
  prepareWorkerBindings,
  probeTerminalEdge,
  terminalWorkerApi,
  planWorkerCutover,
} from "./terminal-worker-plan.mjs";
const H = "MANAGE_TERMINAL_GATEWAY_SECRET",
  I = "MANAGE_TERMINAL_ACCESS_CLIENT_ID",
  S = "MANAGE_TERMINAL_ACCESS_CLIENT_SECRET";
const hmac = "a".repeat(64),
  values = { [H]: hmac, [I]: "mock-id", [S]: "mock-secret" };
const targets = [
  {
    id: "kvm4",
    host: "127.0.0.1",
    port: 22,
    username: "rod",
    hostKeySha256: "SHA256:" + "A".repeat(43),
    privateKey: "do-not-export",
  },
];
const bindings = prepareWorkerBindings(values, hmac, targets);
test("fixed worker bindings, no SSH private key or extra target", () => {
  assert.equal(Object.keys(bindings).length, 5);
  assert.equal(
    bindings.MANAGE_TERMINAL_GATEWAY_URL,
    "https://terminal.migos.club",
  );
  assert.equal(
    JSON.parse(bindings.MANAGE_TERMINAL_VMS)[0].privateKey,
    undefined,
  );
  assert.throws(() => prepareWorkerBindings(values, "b".repeat(64), targets));
  assert.throws(() =>
    prepareWorkerBindings(values, hmac, [...targets, ...targets]),
  );
  assert.throws(() =>
    prepareWorkerBindings(values, hmac, [
      { ...targets[0], host: "external.example" },
    ]),
  );
});
test("edge denies anonymous and verifies Node health with only Access credentials", async () => {
  let turn = 0;
  assert.equal(
    await probeTerminalEdge(bindings, async (url, options) => {
      assert.equal(url, "https://terminal.migos.club/health");
      assert.equal(options.redirect, "manual");
      if (!turn++) {
        assert.equal(options.headers, undefined);
        return new Response(null, { status: 403 });
      }
      assert.deepEqual(options.headers, {
        "CF-Access-Client-Id": "mock-id",
        "CF-Access-Client-Secret": "mock-secret",
      });
      return Response.json({ status: "ok", gateway: "node-ssh2" });
    }),
    true,
  );
});
test("rejects publicly available origin, unrelated redirect, wrong gateway", async () => {
  for (const first of [
    new Response("public"),
    new Response(null, {
      status: 302,
      headers: { Location: "https://unrelated.example" },
    }),
  ]) {
    let calls = 0;
    await assert.rejects(
      probeTerminalEdge(bindings, async () => {
        calls++;
        return first;
      }),
    );
    assert.equal(calls, 1);
  }
  let calls = 0;
  await assert.rejects(
    probeTerminalEdge(bindings, async () =>
      calls++ === 0
        ? new Response(null, { status: 403 })
        : Response.json({ status: "ok", gateway: "legacy" }),
    ),
  );
});
function fixture({ changed = false, failed = false } = {}) {
  const calls = [];
  let writes = 0;
  const worker = terminalWorkerApi({
    apiToken: "mock-worker-token",
    fetcher: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/deployments"))
        return Response.json({
          success: true,
          result: {
            deployments: [
              {
                id: changed ? "changed" : writes ? "new" : "old",
                versions: [
                  {
                    version_id: writes ? "new-version" : "old-version",
                    percentage: 100,
                  },
                ],
              },
            ],
          },
        });
      if (url.endsWith("/secrets"))
        return Response.json({
          success: true,
          result: (writes ? Object.keys(bindings) : []).map((name) => ({
            name,
          })),
        });
      writes++;
      if (failed) throw new Error("mock-secret");
      return Response.json({ success: true, result: {} });
    },
  });
  const deps = {
    vault: { verifyScope: async () => {}, readFixed: async () => values },
    worker,
    readHmac: async () => hmac,
    readTargets: async () => targets,
    probe: async () => true,
    smoke: async () => true,
  };
  return { calls, deps };
}
test("dry run returns only metadata and does not write", async () => {
  const { calls, deps } = fixture();
  const result = await planWorkerCutover(deps);
  assert.equal(result.ok, true);
  assert.equal(result.dryRun, true);
  assert.ok(!JSON.stringify(result).includes('mock-secret'));
  assert.ok(calls.every((c) => c.init.method === "GET"));
});
test("apply requires stable reviewed deployment and successful smoke", async () => {
  for (const options of [
    { expectedDeploymentId: "wrong" },
    { expectedDeploymentId: "old", smoke: async () => false },
  ]) {
    const { calls, deps } = fixture();
    assert.equal(
      (await planWorkerCutover({ ...deps, dryRun: false, ...options })).ok,
      false,
    );
    assert.ok(calls.every((c) => c.init.method === "GET"));
  }
});
test("apply performs exactly one fixed bulk patch and verifies names", async () => {
  const { calls, deps } = fixture();
  const result = await planWorkerCutover({
    ...deps,
    dryRun: false,
    expectedDeploymentId: "old",
  });
  assert.equal(result.ok, true);
  assert.equal(result.previous.deploymentId, "old");
  assert.equal(result.current.present.length, 5);
  const writes = calls.filter((c) => c.init.method === "PATCH");
  assert.equal(writes.length, 1);
  assert.match(writes[0].url, /photointel-manage\/secrets-bulk$/);
  assert.equal(writes[0].init.redirect, "error");
  assert.deepEqual(
    Object.keys(JSON.parse(writes[0].init.body).secrets).sort(),
    Object.keys(bindings).sort(),
  );
});
test("uncertain Worker write is not retried and returns rollback metadata", async () => {
  const { calls, deps } = fixture({ failed: true });
  const result = await planWorkerCutover({
    ...deps,
    dryRun: false,
    expectedDeploymentId: "old",
  });
  assert.equal(result.reconciliationRequired, true);
  assert.equal(result.previous.deploymentId, "old");
  assert.equal(calls.filter((c) => c.init.method === "PATCH").length, 1);
  assert.ok(!JSON.stringify(result).includes("mock-secret"));
});
