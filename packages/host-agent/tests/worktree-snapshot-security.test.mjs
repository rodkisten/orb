import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, symlink, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  assertSnapshotPath,
  readSnapshotFile,
  snapshotLimits,
} from "../src/worktrees/snapshot-policy.mjs";

test("snapshot rejects sensitive paths", () => {
  for (const path of [
    ".env",
    ".env.production",
    "config/.npmrc",
    "private.pem",
    "credentials/server.key",
    ".ssh/id_ed25519",
    "node_modules/package/index.js",
    "../outside",
  ]) {
    assert.throws(() => assertSnapshotPath(path));
  }

  assert.doesNotThrow(() => assertSnapshotPath("src/index.ts"));
});

test("snapshot rejects symlinks, binary and oversized files", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-snapshot-security-"));

  try {
    await writeFile(join(root, "binary.dat"), Buffer.from([0, 1, 2]));

    await writeFile(
      join(root, "large.txt"),
      Buffer.alloc(snapshotLimits.fileBytes + 1, 65),
    );

    await symlink(join(root, "binary.dat"), join(root, "link.txt"));

    await assert.rejects(
      readSnapshotFile(root, "binary.dat"),
      /SNAPSHOT_BINARY_FILE/,
    );

    await assert.rejects(
      readSnapshotFile(root, "large.txt"),
      /SNAPSHOT_FILE_LIMIT/,
    );

    await assert.rejects(
      readSnapshotFile(root, "link.txt"),
      /SNAPSHOT_SYMLINK/,
    );
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
    });
  }
});

test("snapshot preserves executable file mode", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-snapshot-mode-"));

  try {
    await writeFile(join(root, "script.sh"), "#!/bin/sh\n", { mode: 0o755 });

    const file = await readSnapshotFile(root, "script.sh");

    assert.equal(file.mode, "100755");
    assert.equal(file.content.toString(), "#!/bin/sh\n");
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
    });
  }
});

import { execFileSync } from "node:child_process";
import { access } from "node:fs/promises";
import { createSnapshot } from "../src/worktrees/snapshot.mjs";

async function gitFixture(callback) {
  const root = await mkdtemp(join(tmpdir(), "orb-snapshot-git-"));

  const git = (...args) =>
    execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();

  try {
    git("init", "-b", "main");
    git("config", "user.name", "Orb Test");
    git("config", "user.email", "orb@example.test");

    await writeFile(join(root, "index.ts"), "export {};\n");

    await writeFile(join(root, ".env"), "example=placeholder\n");

    await writeFile(join(root, "image.bin"), Buffer.from([0, 1, 2]));

    await writeFile(
      join(root, "large.txt"),
      Buffer.alloc(snapshotLimits.fileBytes + 1, 65),
    );

    git("add", ".");
    git("commit", "-m", "base");

    await callback({
      root,
      git,
      baseSha: git("rev-parse", "HEAD"),
    });
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
    });
  }
}

test("unchanged binary and large files survive snapshots", async () => {
  await gitFixture(async ({ root, git, baseSha }) => {
    await writeFile(join(root, "index.ts"), "export const value = 42;\n");

    const snapshot = await createSnapshot(root, baseSha);

    for (const path of ["image.bin", "large.txt", ".env"]) {
      assert.equal(
        git("rev-parse", `${snapshot.treeSha}:${path}`),
        git("rev-parse", `${baseSha}:${path}`),
      );
    }

    assert.equal(
      git("show", `${snapshot.treeSha}:index.ts`),
      "export const value = 42;",
    );
  });
});

test("changed tracked secrets are rejected, not silently ignored", async () => {
  await gitFixture(async ({ root, baseSha }) => {
    await writeFile(join(root, ".env"), "example=changed\n");

    await assert.rejects(createSnapshot(root, baseSha));
  });
});

test("changed binary files remain unsupported", async () => {
  await gitFixture(async ({ root, baseSha }) => {
    await writeFile(join(root, "image.bin"), Buffer.from([0, 4, 5]));

    await assert.rejects(createSnapshot(root, baseSha), /SNAPSHOT_BINARY_FILE/);
  });
});

test("snapshot never invokes a configured Git clean filter", async () => {
  await gitFixture(async ({ root, git, baseSha }) => {
    await writeFile(join(root, ".gitattributes"), "*.ts filter=orb-test\n");

    git("config", "filter.orb-test.clean", "touch filter-executed; cat");

    git("config", "filter.orb-test.required", "true");

    await writeFile(join(root, "index.ts"), "export const filtered = false;\n");

    const snapshot = await createSnapshot(root, baseSha);

    await assert.rejects(access(join(root, "filter-executed")), {
      code: "ENOENT",
    });

    assert.equal(
      git("show", `${snapshot.treeSha}:index.ts`),
      "export const filtered = false;",
    );
  });
});
