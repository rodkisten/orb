import test from "node:test";
import assert from "node:assert/strict";
import { terminalCloudflare } from "./terminal-secret-cloudflare.mjs";

const id = "12345678-1234-1234-1234-123456789abc";
const name = "manage-to-terminal-gateway";
const token = {
  id,
  name,
  client_id: "mock-id",
  client_secret: "mock-secret",
  expires_at: "2099-01-01T00:00:00Z",
  enabled: true,
};
function fixture({
  entries = [],
  pages = 1,
  createStatus = 200,
  result = token,
  fail = false,
} = {}) {
  const calls = [];
  const api = terminalCloudflare({
    apiToken: "mock-token",
    fetcher: async (url, init) => {
      calls.push({ url: new URL(url), init });
      if (init.method === "GET")
        return Response.json({
          success: true,
          result: entries,
          result_info: {
            page: 1,
            total_pages: pages,
            total_count: entries.length,
          },
        });
      if (init.method === "POST") {
        if (fail) throw new Error("mock-secret");
        return Response.json(
          { success: true, result },
          { status: createStatus },
        );
      }
      return Response.json({ success: true, result: { id } });
    },
  });
  return { api, calls };
}
for (const createStatus of [200, 201]) {
  test(
    "creates fixed token and revokes only own id: " + createStatus,
    async () => {
      const { api, calls } = fixture({ createStatus });
      await api.preflight();
      assert.deepEqual(await api.createTerminalToken(), {
        id,
        clientId: "mock-id",
        clientSecret: "mock-secret",
      });
      assert.deepEqual(JSON.parse(calls[2].init.body), {
        name,
        duration: "8760h",
      });
      assert.ok(
        calls.every(
          (c) =>
            c.url.origin === "https://api.cloudflare.com" &&
            c.url.pathname.startsWith(
              "/client/v4/accounts/549830258550a5d0ada2e37040751904/access/service_tokens",
            ) &&
            c.init.redirect === "error",
        ),
      );
      await assert.rejects(api.revokeTerminalToken("unrelated"));
      await api.revokeTerminalToken(id);
      await assert.rejects(api.revokeTerminalToken(id));
      assert.equal(calls.filter((c) => c.init.method === "DELETE").length, 1);
    },
  );
}
for (const [label, options] of [
  ["duplicate", { entries: [token] }],
  ["incomplete inventory", { pages: 2 }],
]) {
  test("rejects " + label + " without POST", async () => {
    const { api, calls } = fixture(options);
    await assert.rejects(api.createTerminalToken());
    assert.equal(calls.length, 1);
  });
}
test("reuse checks matching active unexpired token", async () => {
  await fixture({ entries: [token] }).api.preflight("mock-id");
  for (const entry of [
    { ...token, enabled: false },
    { ...token, expires_at: "2000-01-01" },
    { ...token, client_id: "different" },
  ]) {
    await assert.rejects(
      fixture({ entries: [entry] }).api.preflight("mock-id"),
    );
  }
  await assert.rejects(fixture().api.preflight("mock-id"));
});
for (const [label, options] of [
  ["lost response", { fail: true }],
  ["invalid id", { result: { ...token, id: "invalid" } }],
]) {
  test("never retries " + label, async () => {
    const { api, calls } = fixture(options);
    await assert.rejects(
      api.createTerminalToken(),
      (error) => !error.message.includes("mock-secret"),
    );
    await assert.rejects(api.createTerminalToken());
    assert.equal(calls.filter((c) => c.init.method === "POST").length, 1);
  });
}
