import test from "node:test";
import assert from "node:assert/strict";
import { createWorker } from "../src/worker.mjs";
import { openQueue } from "../src/queue.mjs";
import { openPreparedImages } from "../src/prepared-images.mjs";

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
