import assert from "node:assert/strict";
import { vpsEnvironment } from "./infisical";

const config = await vpsEnvironment();
const endpoint = new URL(`http://127.0.0.1:${config.ORB_VPS_PORT || 8788}/mcp`);
const bearer = config.ORB_VPS_MCP_TOKEN;
assert.ok(bearer, "Missing ORB_VPS_MCP_TOKEN");

async function send(method: string, params?: object, token?: string) {
  return fetch(endpoint, {
    method: "POST",
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    redirect: "error",
    signal: AbortSignal.timeout(25000),
  });
}

async function call(method: string, params?: object) {
  const response = await send(method, params, bearer);
  assert.equal(response.status, 200, method + " HTTP status");
  const json = await response.json();
  assert.ok(json.result && !json.error, method + " JSON-RPC result");
  assert.ok(!json.result.isError, method + " tool result");
  return json.result;
}

assert.equal((await send("tools/list")).status, 401);
assert.equal((await send("tools/list", {}, "invalid")).status, 401);
const init = await call("initialize", {
  protocolVersion: "2025-03-26",
  capabilities: {},
  clientInfo: { name: "orb-vps-smoke", version: "1.0.0" },
});
assert.equal(init.serverInfo.name, "orb-vps");
const list = await call("tools/list");
assert.ok(
  list.tools.some(
    (tool: { name: string }) => tool.name === "github_file_history",
  ),
);
const result = await call("tools/call", {
  name: "github_file_history",
  arguments: { repository: "rodkisten/orb", path: "README.md", limit: 1 },
});
const evidence = JSON.parse(result.content[0].text);
assert.match(evidence.sha, /^[a-f0-9]{40}$/);
assert.ok(evidence.commits.length > 0, "Expected GitHub commit history");
console.log(
  "MCP: 401, initialize, tools/list (" +
    list.tools.length +
    "), github_file_history OK",
);
