import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createHostServer } from "../src/http.mjs";

const hostToken = "host-token-".padEnd(40, "x");

function serverWith(provisionInfisical) {
  return createHostServer({
    store: {},
    worker: { activeId: null },
    projects: new Map(),
    token: hostToken,
    info: { runtimeSha: "a".repeat(40) },
    provisionInfisical,
  });
}

async function withServer(provisionInfisical, callback) {
  const server = serverWith(provisionInfisical);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();

  try {
    await callback("http://127.0.0.1:" + port + "/admin/infisical-credentials");
  } finally {
    server.close();
    await once(server, "close");
  }
}

test("provisions universal auth only through authenticated host API", async () => {
  let received;
  await withServer(
    async (input) => {
      received = input;
      return {
        configured: true,
        authMode: "universal-auth",
        localLogin: "succeeded",
        canReadOrbSecrets: true,
        apiUrl: "http://127.0.0.1:8093",
      };
    },
    async (url) => {
      const unauthorized = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          clientId: "client-id-12345678",
          clientSecret: "client-secret-1234567890",
        }),
      });
      assert.equal(unauthorized.status, 401);

      const response = await fetch(url, {
        method: "POST",
        headers: {
          authorization: "Bearer " + hostToken,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          clientId: "client-id-12345678",
          clientSecret: "client-secret-1234567890",
        }),
      });

      assert.equal(response.status, 200);
      assert.equal((await response.json()).authMode, "universal-auth");
      assert.deepEqual(received, {
        clientId: "client-id-12345678",
        clientSecret: "client-secret-1234567890",
        token: undefined,
      });
    },
  );
});

test("accepts token authentication without exposing the token", async () => {
  const runtimeToken = "st.compatibility-token-1234567890";
  let received;

  await withServer(
    async (input) => {
      received = input;
      return {
        configured: true,
        authMode: "token",
        localLogin: "succeeded",
        canReadOrbSecrets: true,
        apiUrl: "http://127.0.0.1:8093",
      };
    },
    async (url) => {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          authorization: "Bearer " + hostToken,
          "content-type": "application/json",
        },
        body: JSON.stringify({ token: runtimeToken }),
      });

      assert.equal(response.status, 200);
      const body = await response.text();
      assert.doesNotMatch(body, new RegExp(runtimeToken));
      assert.equal(JSON.parse(body).authMode, "token");
      assert.deepEqual(received, {
        clientId: undefined,
        clientSecret: undefined,
        token: runtimeToken,
      });
    },
  );
});

test("does not expose secret values when provisioning fails", async () => {
  const runtimeToken = "st.compatibility-token-0987654321";

  await withServer(
    async () => {
      throw new Error("Infisical credential validation failed");
    },
    async (url) => {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          authorization: "Bearer " + hostToken,
          "content-type": "application/json",
        },
        body: JSON.stringify({ token: runtimeToken }),
      });

      assert.equal(response.status, 400);
      const body = await response.text();
      assert.doesNotMatch(body, new RegExp(runtimeToken));
      assert.match(body, /validation failed/);
    },
  );
});
