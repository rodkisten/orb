import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, rm, chmod } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { loadMosaicoAuthorizer } from "../session-mosaico-auth.mjs";

const fixture = async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "prisma-mosaico-auth-"));

  t.after(() => rm(directory, { recursive: true, force: true }));

  const put = (file, value) =>
    writeFile(join(directory, file), value, { mode: 0o600 });

  return { directory, put };
};

test("authorization is disabled without an explicit protected environment selector", async (t) => {
  const { directory, put } = await fixture(t);

  await put("mosaico-api-token", "p".repeat(40));
  assert.equal(await loadMosaicoAuthorizer({ directory }), null);
  await put("mosaico-environment", "development");
  assert.equal(await loadMosaicoAuthorizer({ directory }), null);
});

test("development never sends a production token or targets production", async (t) => {
  const { directory, put } = await fixture(t);

  await put("mosaico-environment", "development");
  await put("mosaico-api-token", "p".repeat(40));
  await put("mosaico-api-dev-token", "d".repeat(40));

  let called = false;

  const authorize = await loadMosaicoAuthorizer({
    directory,
    fetchImpl: async (url, init) => {
      called = true;
      assert.equal(new URL(url).origin, "https://dev.mosaico.migos.club");
      assert.equal(init.headers.Authorization, "Bearer " + "d".repeat(40));
      assert.equal(init.redirect, "error");

      return {
        ok: true,
        json: async () => ({ authorized: true, leaseUntil: 12345 }),
      };
    },
  });

  assert.equal(authorize.environment, "development");
  assert.equal(
    await authorize({ operationId: "id", leaseToken: "lease" }),
    12345,
  );
  assert.ok(called);
});

test("rejects world-readable configuration files", async (t) => {
  const { directory, put } = await fixture(t);

  await put("mosaico-environment", "development");
  await put("mosaico-api-dev-token", "d".repeat(40));
  await chmod(join(directory, "mosaico-api-dev-token"), 0o644);
  assert.equal(await loadMosaicoAuthorizer({ directory }), null);
});
