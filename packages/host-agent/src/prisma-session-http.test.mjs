import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";

import { handlePrismaSessionRequest } from "./prisma-session-http.mjs";

import { createSessionHostBridge } from "../../../browser/automation/session-host-bridge.mjs";

async function fixture(t, options = {}) {
  const calls = [];

  const dispatch = createSessionHostBridge({
    client: {
      async request(operation, params) {
        calls.push({ operation, params });

        return {
          operation,
          accepted: true,
        };
      },
    },
  });

  const server = createServer((req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, {
        "content-type": "application/json",
      });

      res.end(JSON.stringify(body));
    };

    void handlePrismaSessionRequest(req, reply, {
      projects: new Set(["orb"]),
      dispatch,
      ...options,
    });
  });

  server.listen(0, "127.0.0.1");

  await once(server, "listening");

  t.after(async () => {
    server.closeAllConnections();

    await new Promise((resolve) => {
      server.close(resolve);
    });
  });

  const url = `http://127.0.0.1:${server.address().port}`;

  async function send(input, method = "POST") {
    const response = await fetch(url, {
      method,
      headers: {
        "content-type": "application/json",
      },
      body:
        method === "POST"
          ? typeof input === "string"
            ? input
            : JSON.stringify(input)
          : undefined,
    });

    return {
      status: response.status,
      body: await response.json(),
    };
  }

  return { calls, send };
}

test("HTTP forwards session creation", async (t) => {
  const { send, calls } = await fixture(t);

  const response = await send({
    operation: "session.create",
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.ok, true);
  assert.equal(calls.length, 1);
});

test("HTTP forwards semantic actions", async (t) => {
  const { send, calls } = await fixture(t);

  const params = {
    sessionId: randomUUID(),
    action: "fill",
    ref: "e1",
    token: randomUUID(),
    value: "Prisma",
  };

  const response = await send({
    operation: "session.run",
    params,
  });

  assert.equal(response.status, 200);
  assert.deepEqual(calls[0].params, params);
});

test("HTTP rejects unsupported methods", async (t) => {
  const { send, calls } = await fixture(t);

  const response = await send(null, "GET");

  assert.equal(response.status, 405);
  assert.equal(calls.length, 0);
});

test("HTTP requires registered project", async (t) => {
  const { send, calls } = await fixture(t, {
    projects: new Set(),
  });

  const response = await send({
    operation: "health",
  });

  assert.equal(response.status, 503);
  assert.equal(calls.length, 0);
});

test("HTTP rejects malformed JSON", async (t) => {
  const { send, calls } = await fixture(t);

  const response = await send("{");

  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
});

test("HTTP rejects oversized bodies", async (t) => {
  const { send, calls } = await fixture(t);

  const response = await send("x".repeat(40000));

  assert.equal(response.status, 413);
  assert.equal(calls.length, 0);
});

test("HTTP rejects arbitrary operations", async (t) => {
  const { send, calls } = await fixture(t);

  const response = await send({
    operation: "evaluate",
  });

  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
});

test("HTTP rejects remote raw selectors", async (t) => {
  const { send, calls } = await fixture(t);

  const response = await send({
    operation: "session.run",
    params: {
      sessionId: randomUUID(),
      action: "click",
      selector: "button",
    },
  });

  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
});

test("HTTP rejects invalid memory pagination", async (t) => {
  const { send, calls } = await fixture(t);

  const response = await send({
    operation: "session.history",
    params: {
      sessionId: randomUUID(),
      index: -1,
    },
  });

  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
});

test("HTTP rejects invalid diff versions", async (t) => {
  const { send, calls } = await fixture(t);

  const response = await send({
    operation: "session.diff",
    params: {
      sessionId: randomUUID(),
      from: 0,
      to: 1,
    },
  });

  assert.equal(response.status, 400);
  assert.equal(calls.length, 0);
});

test("HTTP maps stale references to conflict", async (t) => {
  const { send } = await fixture(t, {
    async dispatch() {
      return {
        ok: false,
        error: {
          code: "STALE_REFERENCE",
          message: "Capture a fresh snapshot",
        },
      };
    },
  });

  const response = await send({
    operation: "health",
  });

  assert.equal(response.status, 409);

  assert.equal(response.body.error.code, "STALE_REFERENCE");
});

test("HTTP hides unexpected internal errors", async (t) => {
  const { send } = await fixture(t, {
    async dispatch() {
      throw new Error("/private/internal/path");
    },
  });

  const response = await send({
    operation: "health",
  });

  assert.equal(response.status, 503);

  assert.equal(JSON.stringify(response).includes("/private"), false);
});
