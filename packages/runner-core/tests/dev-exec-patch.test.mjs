import { test } from "node:test";
import assert from "node:assert/strict";
import { createExecutionPlan } from "../src/index.mjs";
import { selectExecutionMode } from "../src/execution-mode.mjs";
import { preparationDockerfile } from "../src/preparation.mjs";
import { stageTrustedFormatter } from "../src/trusted-format.mjs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repository = "rodkisten/orb";
const sha = "a".repeat(40);

test("developer patch task preserves arbitrary argv", () => {
  const args = ["pnpm", "exec", "oxfmt", "src"];

  const plan = createExecutionPlan(
    { repository, sha, task: "dev-exec-patch", args },
    [repository],
  );

  assert.deepEqual(plan.argv, args);
  assert.equal(plan.limits.timeoutSeconds, 600);
  assert.equal(plan.isolation.network, "none");
  assert.equal(plan.isolation.rootFilesystem, "readonly");
});

test("developer patch task cannot run in fast mode", () => {
  assert.equal(
    selectExecutionMode(
      { task: "dev-exec-patch", argv: ["node"] },
      {
        requestedMode: "fast",
        trustedRevision: true,
        persistentAvailable: true,
      },
    ),
    "isolated",
  );
});

test("developer patch task requires an executable", () => {
  assert.throws(() =>
    createExecutionPlan({ repository, sha, task: "dev-exec-patch", args: [] }, [
      repository,
    ]),
  );
});

test("trusted patch tools are staged independently", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-trusted-patch-"));

  try {
    await stageTrustedFormatter(root);

    for (const file of ["patch-generator.mjs", "dev-exec-patch.mjs"]) {
      const content = await readFile(
        join(root, ".orb-trusted-format", file),
        "utf8",
      );

      assert.ok(content.length > 0);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

for (const profile of ["typescript", "npm", "rust", "python"]) {
  test(`prepared ${profile} image includes trusted patch tools`, () => {
    const dockerfile = preparationDockerfile({
      repository,
      sha,
      profile,
      baseImage: "orb-base@sha256:" + "b".repeat(64),
      cacheKey: "c".repeat(64),
      packageManagerVersion: "12.22.0",
      nestedDirectories: [],
      dependencyFiles: [],
    });

    assert.match(dockerfile, /\/opt\/orb-tools\/patch-generator\.mjs/);

    assert.match(dockerfile, /\/opt\/orb-tools\/dev-exec-patch\.mjs/);
  });
}
