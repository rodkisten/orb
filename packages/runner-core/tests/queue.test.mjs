import test from "node:test";
import assert from "node:assert/strict";
import { openQueue } from "../src/queue.mjs";
import { openPreparedImages } from "../src/prepared-images.mjs";

test("claims once and enforces terminal transitions", () => {
  const q = openQueue(":memory:", ["rodkisten/orb"]);
  try {
    const id = q.enqueue({
      repository: "rodkisten/orb",
      sha: "a".repeat(40),
      task: "test",
    });
    assert.equal(q.claim().id, id);
    assert.equal(q.claim(), null);
    assert.equal(q.finish(id, { status: "succeeded" }), true);
    assert.equal(q.finish(id, { status: "failed" }), false);
    assert.equal(q.get(id).state, "succeeded");
  } finally {
    q.close();
  }
});

test("prepared image mapping cannot silently change", () => {
  const store = openPreparedImages(":memory:");
  try {
    const input = {
      repository: "rodkisten/orb",
      sha: "a".repeat(40),
      image: "orb@sha256:" + "b".repeat(64),
      lockDigest: "c".repeat(64),
    };
    assert.equal(store.register(input), true);
    assert.equal(
      store.register({ ...input, image: "orb@sha256:" + "d".repeat(64) }),
      false,
    );
    assert.equal(store.resolve(input.repository, input.sha), input.image);
    assert.throws(() => store.resolve(input.repository, "e".repeat(40)));
  } finally {
    store.close();
  }
});
