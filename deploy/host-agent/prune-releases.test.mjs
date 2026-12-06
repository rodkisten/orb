import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, readdir, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pruneReleases } from "./prune-releases.mjs";

test("retains active, rollback and newest releases; ignores unrelated paths", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-retention-"));
  try {
    const paths = Array.from({ length: 9 }, (_, i) =>
      join(root, String(i).repeat(40)),
    );
    for (const [i, path] of paths.entries()) {
      await mkdir(path);
      await utimes(path, i + 1, i + 1);
    }
    await symlink(paths[0], join(root, "current"));
    await symlink(paths[0], join(root, "a".repeat(40)));
    await mkdir(join(root, "unrelated"));
    await pruneReleases(root, paths[0], paths[1]);
    const names = await readdir(root);
    assert.equal(names.includes("2".repeat(40)), false);
    assert.equal(names.includes("3".repeat(40)), false);
    for (const i of [0, 1, 4, 5, 6, 7, 8])
      assert.ok(names.includes(String(i).repeat(40)));
    assert.ok(names.includes("unrelated"));
    assert.ok(names.includes("a".repeat(40)));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
