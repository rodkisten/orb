import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createPathGuard,
  assertPublicPath,
} from "../src/worktrees/path-guard.mjs";

import { pinSnapshot, snapshotRef } from "../src/worktrees/pins.mjs";

import { assertFreeSpace } from "../src/worktrees/resource-guard.mjs";

import { createExplorer } from "../src/worktrees/explorer.mjs";

import { createSnapshot } from "../src/worktrees/snapshot.mjs";

import { git } from "../src/worktrees/git.mjs";

async function fixture(action) {
  const root = await mkdtemp(join(tmpdir(), "orb-guards-"));

  const run = (...args) => git(root, args);

  try {
    await run("init", "-b", "main");
    await run("config", "user.name", "Orb Test");
    await run("config", "user.email", "orb@example.test");

    await writeFile(
      join(root, ".gitignore"),
      "private.txt\nhidden/\n*.local\n",
    );

    await writeFile(join(root, "index.ts"), "export {};\n");

    await run("add", ".");
    await run("commit", "-m", "base");

    await action({
      root,
      run,
      baseSha: (await run("rev-parse", "HEAD")).trim(),
    });
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
    });
  }
}

test("shared policy blocks protected paths", () => {
  for (const path of [
    ".npmrc",
    "config/.env.local",
    "keys/server.pem",
    ".ssh/id_rsa",
    ".aws/credentials",
  ]) {
    assert.throws(() => assertPublicPath(path));
  }

  assert.doesNotThrow(() => assertPublicPath("src/index.ts"));
});

test("guard rejects existing and future ignored files", async () => {
  await fixture(async ({ root }) => {
    const guard = createPathGuard(root);

    await writeFile(join(root, "private.txt"), "private placeholder");

    await assert.rejects(
      guard.assertAllowed("private.txt"),
      /WORKTREE_IGNORED_PATH/,
    );

    await assert.rejects(
      guard.assertAllowed("future.local"),
      /WORKTREE_IGNORED_PATH/,
    );

    await guard.assertAllowed("index.ts");
    await guard.assertAllowed("new.ts");
  });
});

test("explorer excludes ignored directories and files", async () => {
  await fixture(async ({ root }) => {
    await mkdir(join(root, "hidden"));

    await writeFile(join(root, "hidden", "data.txt"), "needle");

    await writeFile(join(root, "private.txt"), "needle");

    await writeFile(join(root, "visible.ts"), "needle");

    const guard = createPathGuard(root);

    const explorer = createExplorer(root, {
      visible: guard.visible,
    });

    const tree = await explorer.tree();

    assert.equal(
      tree.entries.some(
        (entry) =>
          entry.path === "private.txt" || entry.path.startsWith("hidden"),
      ),
      false,
    );

    const search = await explorer.search({
      query: "needle",
    });

    assert.deepEqual(
      search.matches.map((match) => match.path),
      ["visible.ts"],
    );
  });
});

test("snapshot pins survive aggressive Git garbage collection", async () => {
  await fixture(async ({ root, run, baseSha }) => {
    await writeFile(join(root, "index.ts"), "export const answer = 42;\n");

    const snapshot = await createSnapshot(root, baseSha);

    const pinned = await pinSnapshot(root, randomUUID(), snapshot);

    await run("gc", "--prune=now");

    assert.equal((await run("rev-parse", pinned.ref)).trim(), snapshot.treeSha);

    assert.equal(
      (await run("show", `${pinned.ref}:index.ts`)).trim(),
      "export const answer = 42;",
    );
  });
});

test("snapshot ref rejects invalid identifiers", () => {
  assert.throws(() => snapshotRef("../escape", "a".repeat(64)));

  assert.throws(() => snapshotRef(randomUUID(), "../escape"));
});

test("disk guard rejects insufficient free space", async () => {
  await assert.rejects(
    assertFreeSpace("/unused", async () => ({
      bavail: 100n,
      bsize: 4096n,
    })),
    /WORKTREE_DISK_LOW/,
  );

  const available = await assertFreeSpace("/unused", async () => ({
    bavail: 1000000n,
    bsize: 4096n,
  }));

  assert.equal(available, 4096000000n);
});
