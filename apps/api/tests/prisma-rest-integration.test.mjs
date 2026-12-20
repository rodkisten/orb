import test from "node:test";
import assert from "node:assert/strict";
import { serveDispatchMcp } from "../src/mcp/server.ts";
import { restToolResponse } from "../src/mcp/rest-response.ts";
import { mcpOpenApi } from "../src/mcp/openapi.ts";

const env = {
  ORB_HOST_AGENT_URL: "https://host.example.test",
  ORB_HOST_AGENT_TOKEN: "test-token",
};
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

async function rpc(method, params) {
  return serveDispatchMcp(
    new Request("https://api.example.test/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }),
    async () => new Response(null, { status: 405 }),
    env,
  );
}

test("Prisma REST catalog exposes network capture and registry tools", async () => {
  const response = await rpc("tools/list", {});

  assert.equal(response.status, 200);

  const result = (await response.json()).result;
  const spec = mcpOpenApi(result.tools);

  for (const name of [
    "prisma_network_start",
    "prisma_network_get",
    "prisma_contract_registry_summary",
    "prisma_contract_registry_diff",
    "flow_submit",
    "flow_status",
  ]) {
    assert.ok(spec.paths["/mcp/tools/" + name]?.post, name);
  }
});

test("REST bridge delivers registered Prisma network and contract registry operations", async (t) => {
  const calls = [];

  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, "https://host.example.test/prisma/sessions");

    const body = JSON.parse(options.body);

    calls.push(body);

    return Response.json({ ok: true, result: { captured: 1 } });
  });

  for (const [name, args] of [
    ["prisma_network_start", { sessionId: id }],
    ["prisma_contract_registry_summary", {}],
  ]) {
    const response = await restToolResponse(
      await rpc("tools/call", { name, arguments: args }),
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { captured: 1 });
  }

  assert.equal(calls[0].operation, "network.start");
  assert.equal(calls[0].params.sessionId, id);
  assert.equal(calls[1].operation, "network.contracts.summary");
});
