import test from "node:test";
import assert from "node:assert/strict";
import { prepareCommit, discoverDependencyInputs } from "../src/builder.mjs";
import { openPreparedImages } from "../src/prepared-images.mjs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const input = { repository: "rodkisten/orb", sha: "a".repeat(40) };
test("builder registers verified digest and cleans up checkout", async () => {
  const registry = openPreparedImages(":memory:");
  let cleaned = 0;
  const options = {
    registry,
    allowedRepositories: [input.repository],
    baseImage: "node@sha256:" + "b".repeat(64),
    checkout: async () => {
      const context = await mkdtemp(join(tmpdir(), "orb-builder-"));
      return {
        ...input,
        context,
        profile: "typescript",
        packageManagerVersion: "12.22.0",
        lockfile: Buffer.from("lock"),
        cleanup: async () => {
          cleaned++;
          await rm(context, { recursive: true, force: true });
        },
      };
    },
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

test("Git tasks are accepted for every supported repository profile", async () => {
  for (const profile of ["typescript", "npm", "rust", "python"]) {
    const registry = openPreparedImages(":memory:");
    const gitInput = {
      repository: "rodkisten/orb",
      sha:
        profile === "typescript"
          ? "a".repeat(40)
          : profile === "npm"
            ? "b".repeat(40)
            : profile === "rust"
              ? "c".repeat(40)
              : "d".repeat(40),
      task: "git-status",
    };
    let built = false;
    let cleaned = false;

    try {
      const result = await prepareCommit(gitInput, {
        registry,
        allowedRepositories: [gitInput.repository],
        baseImages: {
          typescript: "node@sha256:" + "1".repeat(64),
          npm: "node@sha256:" + "2".repeat(64),
          rust: "rust@sha256:" + "3".repeat(64),
          python: "python@sha256:" + "4".repeat(64),
        },
        checkout: async () => {
          const context = await mkdtemp(join(tmpdir(), "orb-" + profile + "-"));
          return {
            repository: gitInput.repository,
            sha: gitInput.sha,
            context,
            profile,
            packageManagerVersion:
              profile === "typescript" ? "12.22.0" : undefined,
            lockfile: Buffer.from("lock-" + profile),
            cleanup: async () => {
              cleaned = true;
              await rm(context, { recursive: true, force: true });
            },
          };
        },
        build: async ({ plan }) => {
          built = true;
          assert.equal(plan.profile, profile);
          return {
            ...plan,
            image: "orb@sha256:" + "e".repeat(64),
          };
        },
      });

      assert.equal(built, true);
      assert.equal(cleaned, true);
      assert.equal(result.profile, profile);
      assert.equal(
        registry.resolve(gitInput.repository, gitInput.sha),
        result.image,
      );
    } finally {
      registry.close();
    }
  }
});

test("dependency discovery reuses source-only changes and rejects ambiguous inputs", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-dependency-inputs-"));
  const lock = Buffer.from(
    "lockfileVersion: 9\nsettings:\n  excludeLinksFromLockfile: false\npackages:\n  jsonfile: 6.2.1\n",
  );
  try {
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({ dependencies: { react: "19.0.0" } }),
    );
    await writeFile(join(root, "pnpm-lock.yaml"), lock);
    const first = await discoverDependencyInputs(root, lock);
    assert.ok(first);
    await writeFile(join(root, "index.ts"), "export const x = 1");
    assert.deepEqual(await discoverDependencyInputs(root, lock), first);
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({ dependencies: { react: "19.1.0" } }),
    );
    assert.notEqual(
      (await discoverDependencyInputs(root, lock)).digest,
      first.digest,
    );
    for (const reference of [
      "link:../local",
      "file:../local",
      "workspace:*",
      "patch:foo",
      "patchedDependencies:",
    ]) {
      assert.equal(
        await discoverDependencyInputs(
          root,
          Buffer.from(`  version: '${reference}'`),
        ),
        null,
      );
    }
    assert.equal(await discoverDependencyInputs(root, lock, ["nested"]), null);
    await writeFile(
      join(root, "pnpm-workspace.yaml"),
      "packages:\\n  - apps/*\\n".replaceAll("\\n", "\n"),
    );
    assert.equal(await discoverDependencyInputs(root, lock), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
