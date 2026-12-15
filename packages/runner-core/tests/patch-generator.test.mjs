import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile, readFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generatePatch } from "../src/patch-generator.mjs";

function git(cwd, ...args) {
  return execFileSync("/usr/bin/git", args, {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
  })
    .toString()
    .trim();
}

async function fixture(fn) {
  const cwd = await mkdtemp(join(tmpdir(), "orb-patch-fixture-"));

  try {
    git(cwd, "init", "-q");
    git(cwd, "config", "user.name", "Orb Test");
    git(cwd, "config", "user.email", "orb@example.invalid");

    await writeFile(join(cwd, "tracked.txt"), "original\n");
    await writeFile(join(cwd, "deleted.txt"), "delete me\n");
    await writeFile(join(cwd, ".gitignore"), "ignored.txt\n");

    git(cwd, "add", ".");
    git(cwd, "commit", "-qm", "base");

    const baseSha = git(cwd, "rev-parse", "HEAD");

    await fn({ cwd, baseSha });
  } finally {
    await rm(cwd, {
      recursive: true,
      force: true,
    });
  }
}

test("exports modifications, deletions and new files", async () => {
  await fixture(async ({ cwd, baseSha }) => {
    await writeFile(join(cwd, "tracked.txt"), "changed\n");
    await writeFile(join(cwd, "new.txt"), "new file\n");
    await rm(join(cwd, "deleted.txt"));

    const patch = (
      await generatePatch({
        cwd,
        baseSha,
      })
    ).toString();

    assert.match(patch, /\+changed/);
    assert.match(patch, /new file mode/);
    assert.match(patch, /deleted file mode/);
    assert.match(patch, /\+new file/);
  });
});

test("exports binary files", async () => {
  await fixture(async ({ cwd, baseSha }) => {
    await writeFile(
      join(cwd, "binary.dat"),
      Buffer.from([0, 255, 128, 42, 0, 12]),
    );

    const patch = (
      await generatePatch({
        cwd,
        baseSha,
      })
    ).toString();

    assert.match(patch, /GIT binary patch/);
  });
});

test("preserves the original Git index", async () => {
  await fixture(async ({ cwd, baseSha }) => {
    await writeFile(join(cwd, "tracked.txt"), "staged\n");

    git(cwd, "add", "tracked.txt");

    const before = await readFile(join(cwd, ".git/index"));

    await writeFile(join(cwd, "tracked.txt"), "unstaged\n");

    const patch = (
      await generatePatch({
        cwd,
        baseSha,
      })
    ).toString();

    assert.match(patch, /\+unstaged/);

    const after = await readFile(join(cwd, ".git/index"));

    assert.deepEqual(after, before);
  });
});

test("excludes ignored files and dependency directories", async () => {
  await fixture(async ({ cwd, baseSha }) => {
    await writeFile(join(cwd, "ignored.txt"), "ignored");

    for (const name of ["node_modules", ".venv"]) {
      await mkdir(join(cwd, name));
      await writeFile(join(cwd, name, "generated"), "dependency");
    }

    const patch = await generatePatch({ cwd, baseSha });

    assert.equal(patch.length, 0);
  });
});

test("unchanged workspace produces an empty patch", async () => {
  await fixture(async ({ cwd, baseSha }) => {
    const patch = await generatePatch({ cwd, baseSha });

    assert.equal(patch.length, 0);
  });
});

test("rejects oversized patches", async () => {
  await fixture(async ({ cwd, baseSha }) => {
    await writeFile(join(cwd, "large.txt"), "x".repeat(4096));

    await assert.rejects(
      generatePatch({
        cwd,
        baseSha,
        maxBytes: 128,
      }),
      /limit exceeded/,
    );
  });
});

test("requires immutable base SHA", async () => {
  await fixture(async ({ cwd }) => {
    await assert.rejects(
      generatePatch({
        cwd,
        baseSha: "main",
      }),
      /Immutable base SHA/,
    );
  });
});

test("generated patch round trips through Git", async () => {
  await fixture(async ({ cwd, baseSha }) => {
    await writeFile(join(cwd, "tracked.txt"), "updated\n");
    await writeFile(join(cwd, "new.txt"), "created\n");
    await writeFile(join(cwd, "binary.dat"), Buffer.from([0, 255, 128, 42]));

    await rm(join(cwd, "deleted.txt"));

    const patch = await generatePatch({ cwd, baseSha });

    const expected = git(cwd, "status", "--porcelain");

    const target = await mkdtemp(join(tmpdir(), "orb-patch-target-"));

    try {
      git(target, "clone", "-q", cwd, "repo");

      const repo = join(target, "repo");
      const file = join(target, "changes.patch");

      await writeFile(file, patch);

      git(repo, "apply", "--check", file);
      git(repo, "apply", file);

      assert.equal(git(repo, "status", "--porcelain"), expected);

      assert.equal(
        await readFile(join(repo, "tracked.txt"), "utf8"),
        "updated\n",
      );

      assert.deepEqual(
        await readFile(join(repo, "binary.dat")),
        Buffer.from([0, 255, 128, 42]),
      );
    } finally {
      await rm(target, {
        recursive: true,
        force: true,
      });
    }
  });
});

test("excludes internal trusted tooling", async () => {
  await fixture(async ({ cwd, baseSha }) => {
    const dir = join(cwd, ".orb-trusted-format");
    await mkdir(dir);
    await writeFile(join(dir, "internal.mjs"), "internal");
    const patch = await generatePatch({ cwd, baseSha });
    assert.equal(patch.length, 0);
  });
});
