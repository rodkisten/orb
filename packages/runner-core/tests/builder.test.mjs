import test from "node:test";
import assert from "node:assert/strict";
import { prepareCommit } from "../src/builder.mjs";
import { openPreparedImages } from "../src/prepared-images.mjs";

const input = { repository: "rodkisten/orb", sha: "a".repeat(40) };
test("builder registers verified digest and cleans up checkout", async () => {
  const registry = openPreparedImages(":memory:");
  let cleaned = 0;
  const options = {
    registry,
    allowedRepositories: [input.repository],
    baseImage: "node@sha256:" + "b".repeat(64),
    checkout: async () => ({
      ...input,
      context: "/isolated/context",
      profile: "typescript",
      packageManagerVersion: "12.22.0",
      lockfile: Buffer.from("lock"),
      cleanup: async () => {
        cleaned++;
      },
    }),
    build: async ({ plan, dockerfile }) => {
      assert.match(dockerfile, /--ignore-scripts/);
      return { ...plan, image: "orb@sha256:" + "c".repeat(64) };
    },
  };
  try {
    const result = await prepareCommit(input, options);
    assert.equal(registry.resolve(input.repository, input.sha), result.image);
    assert.equal(cleaned, 1);
    await assert.rejects(
      prepareCommit(input, {
        ...options,
        build: async () => {
          throw new Error("build failed");
        },
      }),
      /build failed/,
    );
    assert.equal(cleaned, 2);
    await assert.rejects(
      prepareCommit(input, {
        ...options,
        checkout: async () => ({
          ...input,
          sha: "d".repeat(40),
          cleanup: async () => {
            cleaned++;
          },
        }),
      }),
      /provenance mismatch/,
    );
    assert.equal(cleaned, 3);
  } finally {
    registry.close();
  }
});
