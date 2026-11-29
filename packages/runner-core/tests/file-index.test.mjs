import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectSources } from "../src/file-index.mjs";

test("collects source files but ignores symlinks and enforces size limits", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-index-test-"));
  try {
    await writeFile(join(root, "a.ts"), "export {}");
    await writeFile(join(root, "large.ts"), "x".repeat(100));
    await symlink(join(root, "a.ts"), join(root, "link.ts"));
    const result = await collectSources(root, { maxFileBytes: 20 });
    assert.deepEqual(Object.keys(result.files), ["a.ts"]);
    assert.equal(result.warnings.length, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
