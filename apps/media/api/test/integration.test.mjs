import test from "node:test";
import assert from "node:assert/strict";
import { loadWorker } from "./load-worker.mjs";
import { webcrypto, createHash, createHmac } from "node:crypto";

globalThis.crypto ??= webcrypto;
const api = await loadWorker(new URL("../src/index.ts", import.meta.url));
const gateway = await loadWorker(
  new URL("../../gateway/src/index.ts", import.meta.url),
);
const tenantToken = "tenant-test-secret-".repeat(3);
const gatewayToken = "gateway-source-secret-".repeat(3);
const signingKey = "gateway-signing-secret-".repeat(3);
const imagorSecret = "imagor-signing-secret-".repeat(3);
const key = "originals/tenants/client-a/fixture.png";
const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const gatewayEnv = {
  MEDIA_SOURCE_TOKEN: gatewayToken,
  MEDIA_SOURCE_PREFIX: "originals/tenants/client-a/",
  MEDIA_SIGNING_KEY: signingKey,
  MEDIA_ISSUER_TOKEN: "unused-issuer-secret-".repeat(3),
  MEDIA_PREFIX: "derived/",
  MEDIA_BUCKET: {
    async get(requestedKey) {
      if (requestedKey !== key) return null;
      return { body: bytes, httpMetadata: { contentType: "image/png" } };
    },
  },
};
const apiEnv = {
  MEDIA_TENANTS_JSON: JSON.stringify([
    {
      id: "client-a",
      tokenHash: createHash("sha256").update(tenantToken).digest("hex"),
      sourcePrefix: "originals/tenants/client-a/",
    },
  ]),
  MEDIA_SOURCE_TOKEN: gatewayToken,
  MEDIA_SOURCE_GATEWAY_URL: "https://media.example/",
  MEDIA_IMAGOR_URL: "https://imagor.example/",
  MEDIA_IMAGOR_SECRET: imagorSecret,
};
const originalFetch = globalThis.fetch;
test.after(() => {
  globalThis.fetch = originalFetch;
});
function transformRequest(requestedKey = key, token = tenantToken) {
  return new Request("https://api.example/v1/image/transform", {
    method: "POST",
    headers: { Authorization: "Bearer " + token },
    body: JSON.stringify({
      key: requestedKey,
      transform: {
        width: 320,
        height: 240,
        format: "webp",
        quality: 75,
        fit: "contain",
      },
    }),
  });
}
test("tenant API -> private gateway -> signed Imagor URL -> private R2 bytes", async () => {
  globalThis.fetch = async (url, init) => {
    assert.equal(
      url instanceof Request ? url.url : String(url),
      "https://media.example/v1/source/sign",
    );
    return gateway.fetch(new Request(url, init), gatewayEnv);
  };
  const response = await api.fetch(transformRequest(), apiEnv);
  assert.equal(response.status, 200);
  const { url, expires } = await response.json();
  const imagor = new URL(url);
  assert.equal(imagor.origin, "https://imagor.example");
  const segments = imagor.pathname.slice(1).split("/");
  const signature = segments.shift();
  const path = segments.join("/");
  assert.equal(
    signature,
    createHmac("sha256", imagorSecret).update(path).digest("base64url") + "=",
  );
  const encodedSource = path.split("/b64:")[1];
  assert.ok(encodedSource);
  const sourceUrl = Buffer.from(encodedSource, "base64url").toString("utf8");
  assert.ok(!sourceUrl.includes(gatewayToken));
  assert.equal(new URL(sourceUrl).origin, "https://media.example");
  assert.ok(expires <= Math.floor(Date.now() / 1000) + 60);
  const image = await gateway.fetch(new Request(sourceUrl), gatewayEnv);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), bytes);
  const invalid = new URL(sourceUrl);
  invalid.searchParams.set("sig", "0".repeat(64));
  assert.equal(
    (await gateway.fetch(new Request(invalid), gatewayEnv)).status,
    401,
  );
});
test("cross-tenant transform is denied before any source-signing request", async () => {
  globalThis.fetch = () => {
    throw Error("Unexpected gateway call");
  };
  const response = await api.fetch(
    transformRequest("originals/tenants/client-b/private.png"),
    apiEnv,
  );
  assert.equal(response.status, 403);
});
test("invalid client credential cannot reach source-signing gateway", async () => {
  globalThis.fetch = () => {
    throw Error("Unexpected gateway call");
  };
  const response = await api.fetch(
    transformRequest(key, "wrong-credential"),
    apiEnv,
  );
  assert.equal(response.status, 401);
});

test("ambient and blur presets use distinct signed filters", async () => {
  globalThis.fetch = async (url, init) =>
    gateway.fetch(new Request(url, init), gatewayEnv);
  for (const [preset, filter] of [
    ["ambient", ":ambient()"],
    ["blur", ":blur(8)"],
  ]) {
    const response = await api.fetch(
      new Request("https://api.example/v1/image/transform", {
        method: "POST",
        headers: { Authorization: "Bearer " + tenantToken },
        body: JSON.stringify({ key, preset }),
      }),
      apiEnv,
    );
    assert.equal(response.status, 200);
    const { url } = await response.json();
    const [signature, ...segments] = new URL(url).pathname.slice(1).split("/");
    const path = segments.join("/");
    assert.ok(path.includes(filter + ":expire("));
    assert.equal(
      signature,
      createHmac("sha256", imagorSecret).update(path).digest("base64url") + "=",
    );
  }
});
test("rejects mixed preset and custom transform before gateway access", async () => {
  globalThis.fetch = () => {
    throw Error("Unexpected gateway request");
  };
  const response = await api.fetch(
    new Request("https://api.example/v1/image/transform", {
      method: "POST",
      headers: { Authorization: "Bearer " + tenantToken },
      body: JSON.stringify({
        key,
        preset: "ambient",
        transform: { width: 100, height: 100 },
      }),
    }),
    apiEnv,
  );
  assert.equal(response.status, 400);
});

test("persistent derivatives reuse bytes and invalidate on source etag changes", async () => {
  const objects = new Map();
  let etag = "original-v1";
  let renders = 0;
  const image = new Uint8Array([1, 2, 3, 4]);
  const bucket = {
    async head(requested) {
      return requested === key ? { etag } : null;
    },
    async get(requested) {
      const value = objects.get(requested);
      return value ? { body: value.slice(0) } : null;
    },
    async put(requested, value) {
      objects.set(requested, value);
    },
  };
  globalThis.fetch = async (url, init) => {
    if (
      new URL(url instanceof Request ? url.url : url).origin ===
      "https://imagor.example"
    ) {
      renders++;
      return new Response(image, { headers: { "Content-Type": "image/webp" } });
    }
    return gateway.fetch(new Request(url, init), gatewayEnv);
  };
  async function render() {
    const request = transformRequest();
    request.headers.set("Accept", "application/vnd.orb.image");
    return api.fetch(request, { ...apiEnv, MEDIA_BUCKET: bucket });
  }
  for (const expected of ["MISS", "HIT"]) {
    const response = await render();
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Orb-Media-Cache"), expected);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), image);
  }
  assert.equal(renders, 1);
  etag = "original-v2";
  assert.equal((await render()).headers.get("X-Orb-Media-Cache"), "MISS");
  assert.equal(renders, 2);
  assert.equal(objects.size, 2);
  assert.ok(
    [...objects.keys()].every((value) =>
      value.startsWith("derived/client-a/v1/"),
    ),
  );
});
