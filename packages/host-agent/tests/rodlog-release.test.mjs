import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

test("standalone Host Agent release resolves all imports", async () => {
  const directory = await mkdtemp(join(tmpdir(), "orb-host-release-"));

  try {
    const source = fileURLToPath(new URL("../src", import.meta.url));

    await cp(source, join(directory, "src"), {
      recursive: true,
    });

    const service = await import(
      pathToFileURL(join(directory, "src/service.mjs")).href
    );

    assert.equal(typeof service.startHostService, "function");

    const rodlog = await import(
      pathToFileURL(join(directory, "src/rodlog.mjs")).href
    );

    assert.equal(typeof rodlog.normalizeWithRodlog, "function");
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
});
