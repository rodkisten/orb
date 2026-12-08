import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../src/worker.mjs";
import { openQueue } from "../src/queue.mjs";
import { openPreparedImages } from "../src/prepared-images.mjs";

test("worker rebuilds an evicted local image without changing other records", async () => {
  const repository = "rodkisten/orb";
  const sha = "a".repeat(40);
  const other = "d".repeat(40);
  const old = "sha256:" + "b".repeat(64);
  const fresh = "sha256:" + "e".repeat(64);
  const lockDigest = "c".repeat(64);
  const queue = openQueue(":memory:", [repository]);
  const images = openPreparedImages(":memory:");
  images.register({ repository, sha, image: old, lockDigest });
  images.register({ repository, sha: other, image: old, lockDigest });
  let builds = 0;
  const worker = createWorker({
    queue,
    images,
    allowedRepositories: [repository],
    prepare: async (input) => {
      builds++;
      images.register({ ...input, image: fresh, lockDigest });
    },
    ensureImage: async (image) => {
      if (image === old) throw new Error("Prepared image unavailable");
      assert.equal(image, fresh);
    },
    execute: async (input, options) => {
      assert.equal(
        await options.resolvePreparedImage(input.repository, input.sha),
        fresh,
      );
      return { status: "succeeded" };
    },
  });
  try {
    for (let i = 0; i < 2; i++) {
      const id = queue.enqueue({ repository, sha, task: "test" });
      await worker.tick();
      assert.equal(queue.get(id).state, "succeeded");
    }
    assert.equal(builds, 1);
    assert.equal(images.resolve(repository, other), old);
    assert.equal(images.invalidateLocal(repository, sha, old), false);
    assert.equal(images.resolve(repository, sha), fresh);
  } finally {
    queue.close();
    images.close();
  }
});

test("worker prepares once and ensures image before each execution", async () => {
  const repository = "rodkisten/orb";
  const sha = "a".repeat(40);
  const image = "orb@sha256:" + "b".repeat(64);
  const queue = openQueue(":memory:", [repository]);
  const images = openPreparedImages(":memory:");
  let preparations = 0;
  let pulls = 0;
  const worker = createWorker({
    queue,
    images,
    allowedRepositories: [repository],
    prepare: async (input) => {
      preparations++;
      images.register({ ...input, image, lockDigest: "c".repeat(64) });
    },
    ensureImage: async (value) => {
      assert.equal(value, image);
      pulls++;
    },
    execute: async (input, options) => {
      assert.equal(
        await options.resolvePreparedImage(input.repository, input.sha),
        image,
      );
      return { status: "succeeded" };
    },
  });
  try {
    for (let i = 0; i < 2; i++) {
      const id = queue.enqueue({ repository, sha, task: "test" });
      await worker.tick();
      assert.equal(queue.get(id).state, "succeeded");
    }
    assert.equal(preparations, 1);
    assert.equal(pulls, 2);
  } finally {
    queue.close();
    images.close();
  }
});
