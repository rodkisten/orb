import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createConnection } from "node:net";
import { once } from "node:events";

import { startSessionServer } from "./session-server.mjs";

import { createSessionClient } from "./session-client.mjs";

async function fixture(t, dispatch, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "prisma-hardening-"));

  const path = join(directory, "sessions.sock");

  const server = await startSessionServer({
    path,
    dispatch,
    ...options,
  });

  t.after(async () => {
    await server.close();

    await rm(directory, {
      recursive: true,
      force: true,
    });
  });

  return {
    path,
    server,
    client: createSessionClient({ path }),
  };
}

test("disconnected operations retain capacity", async (t) => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();

  const { path, client } = await fixture(
    t,
    async () => {
      entered.resolve();
      await release.promise;
      return true;
    },
    { maxInFlight: 1 },
  );

  const socket = createConnection(path);

  try {
    await once(socket, "connect");

    socket.write(
      JSON.stringify({
        version: 1,
        id: "first",
        operation: "health",
        params: {},
      }) + "\n",
    );

    await entered.promise;

    socket.destroy();

    await assert.rejects(client.health(), { code: "SERVICE_BUSY" });
  } finally {
    socket.destroy();
    release.resolve();
  }
});

test("shutdown drains accepted operations", async (t) => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();

  const { server, client } = await fixture(t, async () => {
    entered.resolve();
    await release.promise;
    return true;
  });

  const request = client.health().catch(() => null);

  await entered.promise;

  let closed = false;

  const shutdown = server.close().then(() => {
    closed = true;
  });

  try {
    await new Promise((resolve) => {
      setImmediate(resolve);
    });

    assert.equal(closed, false);
  } finally {
    release.resolve();
  }

  await shutdown;
  await request;

  assert.equal(closed, true);
});
