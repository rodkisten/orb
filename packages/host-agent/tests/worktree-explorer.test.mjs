import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createExplorer } from "../src/worktrees/explorer.mjs";
import { createSnapshot } from "../src/worktrees/snapshot.mjs";
import { git } from "../src/worktrees/git.mjs";

async function fixture(action) {
  const root = await mkdtemp(join(tmpdir(), "orb-explorer-"));

  try {
    await action(root, createExplorer(root));
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
    });
  }
}

test("creates nested directories and rejects traversal", async () => {
  await fixture(async (root, explorer) => {
    await explorer.mkdir({ path: "src/features" });

    await assert.rejects(explorer.mkdir({ path: "../escape" }));

    const result = await explorer.tree();

    assert.deepEqual(
      result.entries.map((entry) => entry.path),
      ["src", "src/features"],
    );
  });
});

test("tree excludes dependencies, secrets and symlinks", async () => {
  await fixture(async (root, explorer) => {
    await mkdir(join(root, "node_modules"));
    await writeFile(join(root, ".env"), "secret");
    await writeFile(join(root, "index.ts"), "hello");
    await symlink(join(root, "index.ts"), join(root, "alias.ts"));

    const result = await explorer.tree();

    assert.deepEqual(
      result.entries.map((entry) => entry.path),
      ["index.ts"],
    );
  });
});

test("search treats special characters literally", async () => {
  await fixture(async (root, explorer) => {
    await writeFile(
      join(root, "index.ts"),
      "before\nconst a = foo.bar;\nafter\n",
    );

    const result = await explorer.search({
      query: "foo.bar",
    });

    assert.equal(result.matches.length, 1);
    assert.equal(result.matches[0].line, 2);
    assert.equal(result.matches[0].column, 11);
  });
});

test("search supports case insensitive matching", async () => {
  await fixture(async (root, explorer) => {
    await writeFile(join(root, "index.ts"), "HELLO hello");

    const result = await explorer.search({
      query: "hello",
      caseSensitive: false,
    });

    assert.equal(result.matches.length, 2);
  });
});

test("search and tree enforce result limits", async () => {
  await fixture(async (root, explorer) => {
    await writeFile(join(root, "a.ts"), "a a a");
    await writeFile(join(root, "b.ts"), "a");

    const tree = await explorer.tree({ limit: 1 });
    const search = await explorer.search({
      query: "a",
      limit: 1,
    });

    assert.equal(tree.entries.length, 1);
    assert.equal(tree.truncated, true);
    assert.equal(search.matches.length, 1);
    assert.equal(search.truncated, true);
  });
});

test("snapshots are deterministic and preserve the real index", async () => {
  await fixture(async (root) => {
    await git(root, ["init", "-b", "main"]);
    await git(root, ["config", "user.name", "Orb Test"]);
    await git(root, ["config", "user.email", "orb@example.invalid"]);

    await writeFile(join(root, "index.ts"), "original");
    await git(root, ["add", "."]);
    await git(root, ["commit", "-m", "initial"]);

    const sha = (await git(root, ["rev-parse", "HEAD"])).trim();

    const first = await createSnapshot(root, sha);
    const second = await createSnapshot(root, sha);

    assert.equal(first.fingerprint, second.fingerprint);

    await writeFile(join(root, "index.ts"), "modified");
    await writeFile(join(root, "new.ts"), "new");

    const third = await createSnapshot(root, sha);

    assert.notEqual(first.fingerprint, third.fingerprint);

    assert.equal(await git(root, ["diff", "--cached", "--name-only"]), "");

    await rm(join(root, "new.ts"));

    const fourth = await createSnapshot(root, sha);

    assert.notEqual(third.fingerprint, fourth.fingerprint);
  });
});
