import { test } from "node:test";
import assert from "node:assert/strict";
import { requestService } from "./service-http.ts";

test("rejects insecure or unconfigured services", async () => {
  assert.equal(
    await requestService(
      { url: "http://example.com", token: "test" },
      "/jobs",
      undefined,
      100,
    ),
    undefined,
  );
  assert.equal(
    await requestService(
      { url: "https://example.com" },
      "/jobs",
      undefined,
      100,
    ),
    undefined,
  );
});
test("rejects cross-origin endpoints before sending credentials", async () => {
  await assert.rejects(
    requestService(
      { url: "https://example.com", token: "test" },
      "https://other.example/jobs",
      undefined,
      100,
    ),
    /Invalid service endpoint/,
  );
});
test("preserves authenticated JSON transport and disables redirects", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("{}"),
  );
  await requestService(
    {
      url: "https://example.com",
      token: "test",
      accessId: "id",
      accessSecret: "secret",
    },
    "/jobs",
    { id: 1 },
    100,
  );
  const [url, init] = mock.mock.calls[0].arguments;
  assert.equal(url, "https://example.com/jobs");
  assert.equal(init.method, "POST");
  assert.equal(init.headers.get("authorization"), "Bearer test");
  assert.equal(init.headers.get("CF-Access-Client-Id"), "id");
  assert.equal(init.headers.get("CF-Access-Client-Secret"), "secret");
  assert.equal(init.redirect, "manual");
  assert.equal(init.body, '{"id":1}');
});
test("deduplicates repeated GET requests when a dedup cache is registered", async (t) => {
  const { setDedupCache } = await import("./service-http.ts");
  const { DedupCache } = await import("../efficiency/dedup.ts");
  const cache = new DedupCache(60_000, 100);
  setDedupCache(cache);
  try {
    const mock = t.mock.method(
      globalThis,
      "fetch",
      async () => new Response('{"ok":true}', { status: 200 }),
    );
    const config = { url: "https://example.com", token: "test" };
    const first = await requestService(config, "/state", undefined, 100);
    const second = await requestService(config, "/state", undefined, 100);
    assert.equal(mock.mock.calls.length, 1);
    assert.equal(await second.text(), '{"ok":true}');
    assert.equal(await first.text(), '{"ok":true}');

    // POST is never deduplicated.
    await requestService(config, "/state", { write: true }, 100);
    await requestService(config, "/state", { write: true }, 100);
    assert.equal(mock.mock.calls.length, 3);
  } finally {
    setDedupCache(undefined);
  }
});
