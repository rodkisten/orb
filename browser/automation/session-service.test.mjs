import test from "node:test";
import assert from "node:assert/strict";

import { mkdtemp, lstat, rm, writeFile } from "node:fs/promises";

import { tmpdir } from "node:os";
import { join } from "node:path";

import { createSessionClient } from "./session-client.mjs";

import { startSessionService } from "./session-service.mjs";

async function fixture(t, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "prisma-session-"));

  const path = join(directory, "sessions.sock");
  const pages = [];

  const context = {
    async newPage() {
      const page = {
        closed: false,
        operations: [],

        isClosed() {
          return this.closed;
        },

        async bringToFront() {},

        async close() {
          this.closed = true;
        },
      };

      pages.push(page);

      return page;
    },
  };

  const service = await startSessionService({
    path,
    context,

    execute: async (page, signal, params) => {
      signal.throwIfAborted();
      page.operations.push(params.action);

      return {
        count: page.operations.length,
      };
    },

    ...options,
  });

  t.after(async () => {
    await service.close();

    await rm(directory, {
      recursive: true,
      force: true,
    });
  });

  return {
    service,
    context,
    pages,
    path,
    client: createSessionClient({ path }),
  };
}

test("socket permissions are private", async (t) => {
  const { path } = await fixture(t);
  const info = await lstat(path);

  assert.equal(info.isSocket(), true);
  assert.equal(info.mode & 0o777, 0o600);
});

test("health traverses real Unix socket", async (t) => {
  const { client } = await fixture(t);
  const health = await client.health();

  assert.equal(health.version, 1);
  assert.equal(health.sessions, 0);
});

test("session persists across connections", async (t) => {
  const { client, pages, path } = await fixture(t);

  const { id } = await client.create();

  assert.equal(
    (
      await client.run(id, {
        action: "snapshot",
      })
    ).count,
    1,
  );

  const second = createSessionClient({ path });

  assert.equal(
    (
      await second.run(id, {
        action: "snapshot",
      })
    ).count,
    2,
  );

  assert.equal(pages.length, 1);
  assert.equal((await second.status(id)).id, id);
});

test("list and close manage owned pages", async (t) => {
  const { client, pages } = await fixture(t);

  const { id } = await client.create();

  assert.equal((await client.list()).length, 1);

  await client.close(id);

  assert.equal((await client.list()).length, 0);
  assert.equal(pages[0].closed, true);
});

test("takeover preserves owned page", async (t) => {
  const { client, pages } = await fixture(t);

  const { id } = await client.create();

  await client.takeover(id);

  assert.equal(pages[0].closed, false);
  assert.equal((await client.list()).length, 0);
});

test("unknown sessions return protocol errors", async (t) => {
  const { client } = await fixture(t);

  await assert.rejects(client.status("11111111-1111-4111-8111-111111111111"), {
    code: "OPERATION_FAILED",
  });
});

test("capacity applies across clients", async (t) => {
  const { client } = await fixture(t, {
    daemonOptions: {
      maxSessions: 1,
    },
  });

  await client.create();

  await assert.rejects(client.create(), { code: "OPERATION_FAILED" });
});

test("second listener cannot replace active socket", async (t) => {
  const { context, path, client } = await fixture(t);

  await assert.rejects(
    startSessionService({
      context,
      path,
    }),
    /already running/,
  );

  assert.equal((await client.health()).version, 1);
});

test("shutdown removes socket and owned pages", async (t) => {
  const { service, client, path, pages } = await fixture(t);

  await client.create();

  const first = service.close();

  assert.equal(first, service.close());

  await first;

  assert.equal(pages[0].closed, true);

  await assert.rejects(lstat(path), { code: "ENOENT" });
});

test("regular files are never replaced", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "prisma-unsafe-"));

  t.after(() =>
    rm(directory, {
      recursive: true,
      force: true,
    }),
  );

  const path = join(directory, "sessions.sock");

  await writeFile(path, "preserve");

  await assert.rejects(
    startSessionService({
      path,
      context: {},
    }),
    /Unsafe socket path/,
  );

  assert.equal((await lstat(path)).isFile(), true);
});

test("pause and resume traverse the Unix socket", async (t) => {
  const { client, pages } = await fixture(t);
  const { id } = await client.create();

  assert.equal((await client.pause(id)).mode, "manual");

  await assert.rejects(client.run(id, { action: "snapshot" }), {
    code: "SESSION_MANUAL",
  });

  assert.equal((await client.resume(id)).mode, "automation");

  assert.equal((await client.run(id, { action: "snapshot" })).count, 1);

  assert.equal(pages.length, 1);
});
