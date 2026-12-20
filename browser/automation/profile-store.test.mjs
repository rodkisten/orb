import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireProfile } from "./profile-store.mjs";

test("profile persists and concurrent ownership is rejected", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-profile-"));
  try {
    const first = await acquireProfile(root, "prisma");
    await writeFile(join(first.profile, "fixture"), "persistent");
    await assert.rejects(acquireProfile(root, "prisma"), { code: "EEXIST" });
    await first.release();
    const second = await acquireProfile(root, "prisma");
    assert.equal(
      await readFile(join(second.profile, "fixture"), "utf8"),
      "persistent",
    );
    await second.release();
    await assert.rejects(acquireProfile(root, "../default"), /Invalid/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
