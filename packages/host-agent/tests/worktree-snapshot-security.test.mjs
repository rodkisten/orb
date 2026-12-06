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
