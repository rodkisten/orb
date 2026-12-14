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

test("version negotiation is opt-in", async (t) => {
  const mock = t.mock.method(
    globalThis,
    "fetch",
    async () => new Response("{}"),
  );

  const config = {
    url: "https://example.com",
    token: "test",
  };

  await requestService(config, "/jobs", undefined, 100);

  await requestService(config, "/jobs", undefined, 100, { protocol: 1 });

  const legacy = mock.mock.calls[0].arguments[1];
  const modern = mock.mock.calls[1].arguments[1];

  assert.equal(legacy.headers.get("X-Orb-Protocol"), null);

  assert.equal(modern.headers.get("X-Orb-Protocol"), "1");
});
