import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git, assertSha, assertBranch } from "../src/worktrees/git.mjs";
import { openWorktreeStore } from "../src/worktrees/store.mjs";
import { createWorktreeEngine } from "../src/worktrees/engine.mjs";

test("rejects unsafe branch names and mutable revisions", () => {
  for (const branch of ["--help", "../main", "a//b", "a/"])
    assert.throws(() => assertBranch(branch));

  assert.throws(() => assertSha("main"));
  assert.doesNotThrow(() => assertBranch("feat/example"));
});

test("persistent session transitions are compare-and-swap", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-wt-"));
  const filename = join(root, "sessions.sqlite");

  try {
    let store = openWorktreeStore(filename);

    store.create({
      id: "session",
      project: "demo",
      repository: "rodkisten/demo",
      branch: "main",
      baseSha: "a".repeat(40),
    });

    store.transition("session", "creating", "ready");

    assert.throws(() => store.transition("session", "creating", "failed"));

    store.close();
    store = openWorktreeStore(filename);

    assert.equal(store.get("session").state, "ready");
    store.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("real Git worktrees preserve the primary checkout", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-wt-"));
  const repo = join(root, "repo");
  const sessions = join(root, "sessions");

  await mkdir(repo);
  await git(repo, ["init", "-b", "main"]);
  await git(repo, ["config", "user.name", "Orb Test"]);
  await git(repo, ["config", "user.email", "orb@example.invalid"]);
  await writeFile(join(repo, "index.ts"), "export const value = 1;\n");
  await git(repo, ["add", "."]);
  await git(repo, ["commit", "-m", "initial"]);

  const sha = (await git(repo, ["rev-parse", "HEAD"])).trim();
  const store = openWorktreeStore(":memory:");

  try {
    const engine = createWorktreeEngine({
      checkFreeSpace: async () => 2n * 1024n * 1024n * 1024n,
      root: sessions,
      store,
      projects: new Map([
        [
          "demo",
          {
            directory: repo,
            repository: "rodkisten/demo",
          },
        ],
      ]),
      runGit: async (directory, args) => {
        if (args[0] === "remote")
          return "https://github.com/rodkisten/demo.git";
        if (args[0] === "fetch") return "";
        if (args[1]?.startsWith("refs/orb-host/worktrees/")) return sha;
        return git(directory, args);
      },
    });

    const first = await engine.create({
      project: "demo",
      branch: "main",
      baseSha: sha,
    });

    const second = await engine.create({
      project: "demo",
      branch: "main",
      baseSha: sha,
    });

    assert.notEqual(first.id, second.id);

    await writeFile(
      join(sessions, first.id, "index.ts"),
      "export const value = 2;\n",
    );

    assert.equal((await engine.status(first.id)).dirty, true);
    assert.equal((await engine.status(second.id)).dirty, false);
    assert.match((await engine.diff(first.id)).diff, /value = 2/);

    await assert.rejects(engine.discard(first.id), /UNPUBLISHED_CHANGES/);

    await engine.discard(second.id);

    assert.equal((await git(repo, ["status", "--porcelain"])).trim(), "");

    assert.equal(
      (await git(repo, ["branch", "--show-current"])).trim(),
      "main",
    );
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
