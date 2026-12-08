import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createHostServer } from "../src/http.mjs";

const hostToken = "host-token-".padEnd(40, "x");
const firstExecToken = "a".repeat(64);
const secondExecToken = "b".repeat(64);

function auth(value) {
  return { authorization: "Bearer " + value };
}

test("rotates exec authentication without restarting the Host Agent", async () => {
  let persisted = null;
  const server = createHostServer({
    store: { listExec: () => [] },
    worker: { activeId: null },
    projects: new Map(),
    token: hostToken,
    execToken: firstExecToken,
    info: {},
    provisionExecToken: async (token) => {
      persisted = token;
      return { configured: true };
    },
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const base = "http://127.0.0.1:" + port;

  try {
    const before = await fetch(base + "/v1/health", {
      headers: auth(firstExecToken),
    });
    assert.equal(before.status, 200);

    const hostCredentialCannotExec = await fetch(base + "/v1/health", {
      headers: auth(hostToken),
    });
    assert.equal(hostCredentialCannotExec.status, 401);

    const rotated = await fetch(base + "/admin/exec-token", {
      method: "POST",
      headers: {
        ...auth(hostToken),
        "content-type": "application/json",
      },
      body: JSON.stringify({ token: secondExecToken }),
    });
    assert.equal(rotated.status, 200);
    assert.equal(persisted, secondExecToken);

    const oldCredential = await fetch(base + "/v1/health", {
      headers: auth(firstExecToken),
    });
    assert.equal(oldCredential.status, 401);

    const newCredential = await fetch(base + "/v1/health", {
      headers: auth(secondExecToken),
    });
    assert.equal(newCredential.status, 200);
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("rejects reuse of the administrative Host Agent token for exec", async () => {
  const server = createHostServer({
    store: { listExec: () => [] },
    worker: { activeId: null },
    projects: new Map(),
    token: hostToken,
    info: {},
    provisionExecToken: async () => ({ configured: true }),
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();

  try {
    const response = await fetch(
      "http://127.0.0.1:" + port + "/admin/exec-token",
      {
        method: "POST",
        headers: {
          ...auth(hostToken),
          "content-type": "application/json",
        },
        body: JSON.stringify({ token: hostToken }),
      },
    );
    assert.equal(response.status, 400);
  } finally {
    server.close();
    await once(server, "close");
  }
});
