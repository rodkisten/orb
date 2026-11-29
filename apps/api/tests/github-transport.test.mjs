import assert from "node:assert/strict";
import { test } from "node:test";
import { githubFetch } from "../src/mcp/github-client.ts";

test("GitHub transport rejects foreign origins before fetch", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () => new Response());
  for (const url of [
    "https://example.com",
    "http://api.github.com",
    "https://api.github.com.example.com",
    "https://user:pass@api.github.com",
  ]) {
    await assert.rejects(githubFetch(url), /Invalid GitHub API origin/);
  }
  assert.equal(mock.mock.callCount(), 0);
});

test("GitHub transport never follows redirects and preserves status", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://example.com" },
      }),
  );
  const result = await githubFetch("https://api.github.com/repos/a/b", {
    redirect: "follow",
    headers: { Authorization: "Bearer test-token" },
  });
  assert.equal(result.status, 302);
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(mock.mock.calls[0].arguments[1].redirect, "manual");
});

test("GitHub transport normalizes bodyless mutations and preserves signals", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 204 }),
  );
  const signal = new AbortController().signal;
  await githubFetch("https://api.github.com/test", { method: "POST", signal });
  const init = mock.mock.calls[0].arguments[1];
  assert.equal(init.body, "{}");
  assert.equal(init.headers.get("content-type"), "application/json");
  assert.equal(init.signal, signal);
  await githubFetch("https://api.github.com/test", { method: "GET" });
  assert.equal(mock.mock.calls[1].arguments[1].body, undefined);
  assert.ok(mock.mock.calls[1].arguments[1].signal instanceof AbortSignal);
});

test("GitHub transport preserves explicit payload and never retries mutations", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError("network failure");
  });
  await assert.rejects(
    githubFetch("https://api.github.com/test", {
      method: "POST",
      body: '{"ref":"main"}',
    }),
    TypeError,
  );
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(mock.mock.calls[0].arguments[1].body, '{"ref":"main"}');
});
