import { test } from "node:test";
import assert from "node:assert/strict";
import { Script } from "node:vm";
import { build } from "esbuild";
import { mkdtemp, rm } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";

test("generates a self-contained early bootstrap", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const dir = await mkdtemp(join(root, ".bootstrap-test-"));
  try {
    const outfile = join(dir, "plugin.mjs");
    await build({
      entryPoints: [join(root, "src/vite.ts")],
      bundle: true,
      platform: "node",
      format: "esm",
      packages: "external",
      outfile,
    });
    const { errorCatcher } = await import(pathToFileURL(outfile).href);
    const plugin = errorCatcher({
      dsn: "https://test@errors.migos.club/1",
      nonce: "test-nonce",
    });
    const [tag] = await plugin.transformIndexHtml.handler();
    assert.equal(tag.tag, "script");
    assert.equal(tag.injectTo, "head-prepend");
    assert.equal(tag.attrs.nonce, "test-nonce");
    assert.ok(tag.children.length > 0);
    assert.doesNotMatch(tag.children, /<\/script/i);
    new Script(tag.children);
    assert.throws(() => errorCatcher({ dsn: "https://test@example.com/1" }));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
