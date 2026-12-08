import assert from "node:assert/strict";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { persistHostExecToken } from "../src/exec-token.mjs";

test("persists one dedicated exec token with mode 0600", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-host-exec-token-"));
  const envFile = join(root, "env");
  await writeFile(
    envFile,
    "ORB_HOST_TOKEN=host-token\nORB_EXEC_TOKEN=" + "1".repeat(64) + "\n",
  );

  const token = "a".repeat(64);
  await persistHostExecToken(envFile, token);

  const content = await readFile(envFile, "utf8");
  assert.match(content, /^ORB_HOST_TOKEN=host-token$/m);
  assert.match(content, new RegExp("^ORB_EXEC_TOKEN=" + token + "$", "m"));
  assert.equal(content.match(/^ORB_EXEC_TOKEN=/gm)?.length, 1);
  assert.equal((await stat(envFile)).mode & 0o777, 0o600);
});

test("rejects malformed exec tokens", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-host-exec-token-"));
  const envFile = join(root, "env");

  await assert.rejects(
    persistHostExecToken(envFile, "too-short"),
    /Invalid Host Agent exec token/,
  );

  await assert.rejects(
    persistHostExecToken(envFile, "g".repeat(64)),
    /Invalid Host Agent exec token/,
  );
});
