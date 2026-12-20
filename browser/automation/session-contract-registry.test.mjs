import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startSessionService } from "./session-service.mjs";
import { createSessionClient } from "./session-client.mjs";
import { createSessionHostBridge } from "./session-host-bridge.mjs";
import {
  normalizeContract,
  contractFingerprint,
} from "./contract-registry.mjs";

const target = {
  id: "test",
  type: "page",
  webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/test",
};

test("capture persists only sanitized contract versions, including after restart", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "prisma-contract-session-"));
  const path = join(dir, "sessions.sock");
  const registryPath = join(dir, "registry", "contracts.sqlite");
  let listener;
  let service;
  const start = () =>
    startSessionService({
      context: {},
      path,
      registryPath,
      inspectorOptions: {
        fetchTargets: async () => [target],
        connect: async () => ({
          subscribe(fn) {
            listener = fn;
            return () => {
              listener = null;
            };
          },
          async send(method) {
            if (method === "Network.getResponseBody") {
              return {
                body: JSON.stringify({
                  data: {
                    result: {
                      count: 2,
                      private_dynamic_response: "private-scalar",
                    },
                  },
                }),
              };
            }
          },
          close() {},
        }),
      },
    });
  t.after(async () => {
    await service?.close();
    await rm(dir, { recursive: true, force: true });
  });
  service = await start();
  const client = createSessionClient({ path });
  const bridge = createSessionHostBridge({ client });
  const request = (operation, params = {}) => client.request(operation, params);
  const initial = await request("network.contracts.summary");
  assert.equal(initial.versions, 0);
  const { id } = await request("network.start", { tabId: target.id });
  async function emit(
    requestId,
    queryId,
    operation = "HomeTimeline",
    method = "GET",
    host = "x.com",
  ) {
    await listener("Network.requestWillBeSent", {
      requestId,
      request: {
        url: "https://" + host + "/i/api/graphql/" + queryId + "/" + operation,
        method,
        postData: JSON.stringify({
          variables: { count: 10, private_dynamic_key: "private-value" },
          features: {
            responsive_web_edit_tweet_api_enabled: true,
            unknown_feature: true,
          },
          fieldToggles: { withArticlePlainText: true, private_toggle: false },
        }),
      },
    });
    await listener("Network.responseReceived", {
      requestId,
      response: { status: 200 },
    });
    await listener("Network.loadingFinished", { requestId });
    await listener("Network.loadingFinished", { requestId });
  }
  await emit("1", "synthetic1");
  await emit("2", "synthetic1");
  await emit("3", "synthetic2");
  await emit("4", "synthetic1", "PrivateDynamicOperation");
  await emit("5", "synthetic1", "HomeTimeline", "OPTIONS");
  await emit("6", "synthetic1", "HomeTimeline", "GET", "example.org");
  assert.equal(await request("network.stop", { captureId: id }), true);
  assert.equal(await request("network.clear", { captureId: id }), true);
  const page = await request("network.contracts.page", { index: 0 });
  assert.equal(page.total, 2);
  const first = page.entries.find(
    (row) => row.contract.queryId === "synthetic1",
  );
  assert.equal(first.observations, 2);
  assert.deepEqual(first.contract.variables, ["count"]);
  assert.deepEqual(first.contract.features, [
    "responsive_web_edit_tweet_api_enabled",
  ]);
  assert.deepEqual(first.contract.fieldToggles, ["withArticlePlainText"]);
  assert.equal(
    first.contract.responseSchema.fields.data.fields.result.type,
    "object",
  );
  assert.doesNotMatch(
    JSON.stringify(page),
    /private_dynamic|private-value|private-scalar|unknown_feature|private_toggle|PrivateDynamicOperation|example\.org/,
  );
  assert.equal(
    (
      await bridge({
        operation: "network.contracts.page",
        params: { index: -1 },
      })
    ).ok,
    false,
  );
  assert.equal(
    (await bridge({ operation: "network.contracts.summary" })).result.versions,
    2,
  );
  assert.equal((await client.health()).contractRegistry.versions, 2);
  const identity = { operation: "HomeTimeline", method: "GET" };
  const history = await bridge({
    operation: "network.contracts.history",
    params: identity,
  });
  assert.equal(history.ok, true);
  assert.equal(history.result.total, 2);
  assert.equal(history.result.entries[0].changes.classification, "request");
  const { from, to } = history.result.entries[0];
  const diff = await bridge({
    operation: "network.contracts.diff",
    params: { ...identity, from, to },
  });
  assert.equal(diff.ok, true);
  assert.equal(diff.result.changes.queryId.after, "synthetic2");
  assert.equal(
    (
      await bridge({
        operation: "network.contracts.diff",
        params: { ...identity, from: "bad", to },
      })
    ).ok,
    false,
  );
  assert.equal((await client.health()).contractRegistry.history.changes, 1);
  assert.doesNotMatch(
    JSON.stringify(history),
    /private_dynamic|private-value|private-scalar/,
  );
  await service.close();
  const raw = await readFile(registryPath);
  assert.doesNotMatch(
    raw.toString("utf8"),
    /private_dynamic|private-value|private-scalar|unknown_feature|private_toggle/,
  );
  assert.equal((await stat(registryPath)).mode & 0o777, 0o600);
  service = await start();
  const reopened = await request("network.contracts.page", { index: 0 });
  assert.deepEqual(reopened.entries, page.entries);
  assert.deepEqual(
    await request("network.contracts.history", identity),
    history.result,
  );
});

test("legacy fingerprints and bounded response schema normalization remain stable", () => {
  const legacy = {
    operation: "HomeTimeline",
    queryId: "synthetic",
    endpoint: "https://x.com/graphql/synthetic/HomeTimeline",
    method: "GET",
    variables: ["count"],
    features: [],
  };
  assert.deepEqual(normalizeContract(legacy), legacy);
  const withSchema = {
    ...legacy,
    responseSchema: {
      type: "object",
      fields: {
        data: {
          type: "array",
          items: [{ type: "string" }, { type: "number" }],
        },
        private_dynamic: { type: "string" },
      },
    },
  };
  const normalized = normalizeContract(withSchema);
  assert.deepEqual(normalizeContract(normalized), normalized);
  assert.notEqual(contractFingerprint(withSchema), contractFingerprint(legacy));
  assert.doesNotMatch(JSON.stringify(normalized), /private_dynamic/);
});
