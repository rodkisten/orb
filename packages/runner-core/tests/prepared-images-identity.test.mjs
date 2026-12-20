import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openPreparedImages } from "../src/prepared-images.mjs";

test("runtime identities isolate cached images and preserve old registrations", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-image-identity-"));
  const file = join(root, "images.sqlite");
  const old = openPreparedImages(file, "old");
  const current = openPreparedImages(file, "current");
  const repository = "rodkisten/orb";
  const sha = "a".repeat(40);
  const lockDigest = "b".repeat(64);
  const image = "sha256:" + "c".repeat(64);
  const replacement = "sha256:" + "d".repeat(64);
  try {
    assert.equal(old.register({ repository, sha, lockDigest, image }), true);
    assert.throws(
      () => current.resolve(repository, sha),
      /Commit image not prepared/,
    );
    assert.equal(
      current.register({ repository, sha, lockDigest, image: replacement }),
      true,
    );
    assert.equal(current.resolve(repository, sha), replacement);
    assert.equal(old.resolve(repository, sha), image);
    assert.equal(current.list().length, 2);
    assert.equal(current.invalidateLocal(repository, sha, image), true);
    assert.throws(
      () => old.resolve(repository, sha),
      /Commit image not prepared/,
    );
    assert.equal(current.resolve(repository, sha), replacement);
  } finally {
    current.close();
    old.close();
    await rm(root, { recursive: true, force: true });
  }
});
