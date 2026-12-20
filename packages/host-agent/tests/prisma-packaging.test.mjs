import assert from "node:assert/strict";
import { test } from "node:test";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const source = new URL("../src/", import.meta.url);

const browser = new URL("../../../browser/automation/", import.meta.url);

const modules = [
  "session-client.mjs",
  "session-protocol.mjs",
  "session-host-bridge.mjs",
];

test("packaged transport matches canonical modules", () => {
  for (const name of modules) {
    const original = readFileSync(new URL(name, browser));

    const packaged = readFileSync(new URL(`prisma-transport/${name}`, source));

    assert.deepEqual(packaged, original);
  }
});

test("standalone release resolves Prisma transport", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "prisma-release-"));

  t.after(() => {
    rmSync(root, {
      recursive: true,
      force: true,
    });
  });

  const destination = join(root, "src");

  cpSync(source, destination, {
    recursive: true,
  });

  const entry = pathToFileURL(join(destination, "prisma-session-http.mjs"));

  const module = await import(entry.href);

  assert.equal(typeof module.handlePrismaSessionRequest, "function");
});
