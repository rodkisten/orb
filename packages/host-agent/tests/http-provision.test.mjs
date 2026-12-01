import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createHostServer } from "../src/http.mjs";

const token = "host-token-".padEnd(40, "x");

function serverWith(provisionInfisical) {
  return createHostServer({
    store: {},
    worker: { activeId: null },
    projects: new Map(),
    token,
    info: { runtimeSha: "a".repeat(40) },
    provisionInfisical,
  });
}

test("provisions machine identity only through authenticated host API", async () => {
  let received;
  const server = serverWith(async (input) => {
    received = input;
    return {
      configured: true,
      localLogin: "succeeded",
      canReadOrbSecrets: true,
      apiUrl: "http://127.0.0.1:8093",
    };
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const url =
    "http://127.0.0.1:" +
    port +
    "/admin/infisical-machine-identity";

  try {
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
        authorization: "Bearer " + token,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        clientId: "client-id-12345678",
        clientSecret: "client-secret-1234567890",
      }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      configured: true,
      localLogin: "succeeded",
      canReadOrbSecrets: true,
      apiUrl: "http://127.0.0.1:8093",
    });
    assert.deepEqual(received, {
      clientId: "client-id-12345678",
      clientSecret: "client-secret-1234567890",
    });
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("does not expose secret values when provisioning fails", async () => {
  const secret = "client-secret-1234567890";
  const server = serverWith(async () => {
    throw new Error("Infisical machine identity validation failed");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();

  try {
    const response = await fetch(
      "http://127.0.0.1:" +
        port +
        "/admin/infisical-machine-identity",
      {
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          clientId: "client-id-12345678",
          clientSecret: secret,
        }),
      },
    );
    assert.equal(response.status, 400);
    const body = await response.text();
    assert.doesNotMatch(body, new RegExp(secret));
    assert.match(body, /validation failed/);
  } finally {
    server.close();
    await once(server, "close");
  }
});
