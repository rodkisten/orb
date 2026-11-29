import test from "node:test";
import assert from "node:assert/strict";
import {
  createPreparationPlan,
  preparationDockerfile,
  registerPreparation,
} from "../src/preparation.mjs";
import { openPreparedImages } from "../src/prepared-images.mjs";

const repository = "rodkisten/orb";
const sha = "a".repeat(40);
const base = "node@sha256:" + "b".repeat(64);
const plan = (commit = sha, lock = "lock") =>
  createPreparationPlan(
    { repository, sha: commit },
    [repository],
    base,
    Buffer.from(lock),
  );

test("dependency cache is stable across commits but changes with lockfile", () => {
  assert.equal(plan().cacheKey, plan("c".repeat(40)).cacheKey);
  assert.notEqual(plan().cacheKey, plan(sha, "other").cacheKey);
  assert.match(
    preparationDockerfile(plan()),
    /--frozen-lockfile --ignore-scripts/,
  );
  assert.throws(() =>
    createPreparationPlan(
      { repository, sha },
      [repository],
      "node:latest",
      Buffer.from("lock"),
    ),
  );
});

test("registry accepts only matching preparation provenance", () => {
  const registry = openPreparedImages(":memory:");
  try {
    const p = plan();
    const result = {
      repository,
      sha,
      lockDigest: p.lockDigest,
      image: "orb@sha256:" + "d".repeat(64),
    };
    assert.throws(() =>
      registerPreparation(registry, p, { ...result, sha: "e".repeat(40) }),
    );
    assert.equal(registerPreparation(registry, p, result), true);
    assert.equal(registry.resolve(repository, sha), result.image);
  } finally {
    registry.close();
  }
});
