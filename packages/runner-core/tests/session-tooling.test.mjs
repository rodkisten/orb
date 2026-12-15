import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { mkdtempSync, rmSync } from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import { stageTrustedFormatter } from "../src/trusted-format.mjs";

import { preparationDockerfile } from "../src/preparation.mjs";

const tools = [
  "patch-validation",
  "session-restore",
  "session-runtime",
  "dev-session-exec",
];

test("stages trusted session tools outside candidate code", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "orb-session-tooling-"));

  t.after(() =>
    rmSync(root, {
      recursive: true,
      force: true,
    }),
  );

  await stageTrustedFormatter(root);

  for (const tool of tools) {
    const actual = await readFile(
      join(root, ".orb-trusted-format", `${tool}.mjs`),
    );

    const expected = await readFile(
      new URL(`../src/${tool}.mjs`, import.meta.url),
    );

    assert.deepEqual(actual, expected);
  }
});

test("prepared images include every session runtime dependency", () => {
  const dockerfile = preparationDockerfile({
    baseImage: "ghcr.io/rodkisten/base@sha256:" + "a".repeat(64),
    cacheKey: "b".repeat(64),
    sha: "c".repeat(40),
    profile: "typescript",
    packageManagerVersion: "12.22.0",
    nestedDirectories: [],
    dependencyFiles: [],
  });

  for (const tool of tools) {
    assert.ok(
      dockerfile.includes(`/opt/orb-tools/${tool}.mjs`),
      `Missing trusted tool: ${tool}`,
    );
  }
});
