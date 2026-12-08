import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, unlink, chmod } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { git } from "../src/worktrees/git.mjs";
import { createSnapshot } from "../src/worktrees/snapshot.mjs";
import { pinSnapshot } from "../src/worktrees/pins.mjs";
import { exportChangeSet } from "../src/worktrees/changeset.mjs";

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "orb-changeset-"));
  t.after(() => rm(directory, { recursive: true, force: true }));

  await git(directory, ["init", "-b", "main"]);
  await git(directory, ["config", "user.name", "Orb Test"]);
  await git(directory, ["config", "user.email", "orb@example.test"]);

  await writeFile(join(directory, "index.ts"), "export const x = 1;\n");
  await writeFile(join(directory, "remove.ts"), "export {};\n");

  await git(directory, ["add", "."]);
  await git(directory, ["commit", "-m", "base"]);

  const baseSha = (await git(directory, ["rev-parse", "HEAD"])).trim();
  const id = randomUUID();

  async function snapshot() {
    return pinSnapshot(directory, id, await createSnapshot(directory, baseSha));
  }

  function changeset(fingerprint) {
    return exportChangeSet(directory, id, baseSha, fingerprint);
  }

  return { directory, baseSha, id, snapshot, changeset };
}

test("exports additions, updates and deletions from pinned Git objects", async (t) => {
  const f = await fixture(t);

  await writeFile(join(f.directory, "index.ts"), "export const x = 2;\n");
  await writeFile(join(f.directory, "new.ts"), "export {};");
  await unlink(join(f.directory, "remove.ts"));

  const snapshot = await f.snapshot();

  // Mutable worktree changes must not affect the pinned export.
  await writeFile(join(f.directory, "index.ts"), "export const x = 999;\n");

  const result = await f.changeset(snapshot.fingerprint);

  assert.equal(result.treeSha, snapshot.treeSha);
  assert.equal(result.fileCount, 3);

  assert.deepEqual(result.files, [
    { path: "index.ts", content: "export const x = 2;\n" },
    { path: "new.ts", content: "export {};" },
    { path: "remove.ts", delete: true },
  ]);
});

test("preserves UTF-8, BOM and CRLF exactly", async (t) => {
  const f = await fixture(t);
  const content = "\uFEFF// Jardim 🌻\r\nexport {};\r\n";

  await writeFile(join(f.directory, "index.ts"), content);

  const snapshot = await f.snapshot();
  const result = await f.changeset(snapshot.fingerprint);

  assert.equal(result.files[0].content, content);
});

test("exports an empty immutable change set", async (t) => {
  const f = await fixture(t);
  const snapshot = await f.snapshot();
  const result = await f.changeset(snapshot.fingerprint);

  assert.equal(result.empty, true);
  assert.deepEqual(result.files, []);
});

test("rejects snapshots from another session", async (t) => {
  const f = await fixture(t);
  const snapshot = await f.snapshot();

  await assert.rejects(
    exportChangeSet(f.directory, randomUUID(), f.baseSha, snapshot.fingerprint),
  );
});

test("rejects a mismatched fingerprint", async (t) => {
  const f = await fixture(t);
  const snapshot = await f.snapshot();

  const wrong = "a".repeat(64);

  await git(f.directory, [
    "update-ref",
    `refs/orb-host/snapshots/${f.id}/${wrong}`,
    snapshot.treeSha,
  ]);

  await assert.rejects(f.changeset(wrong), /SNAPSHOT_FINGERPRINT_MISMATCH/);
});

test("rejects executable mode changes unsupported by commit engine", async (t) => {
  const f = await fixture(t);

  await chmod(join(f.directory, "index.ts"), 0o755);

  const snapshot = await f.snapshot();

  await assert.rejects(
    f.changeset(snapshot.fingerprint),
    /CHANGESET_UNSUPPORTED_MODE/,
  );
});

test("rejects new executable files", async (t) => {
  const f = await fixture(t);
  const path = join(f.directory, "script.sh");

  await writeFile(path, "#!/bin/sh\n");
  await chmod(path, 0o755);

  const snapshot = await f.snapshot();

  await assert.rejects(
    f.changeset(snapshot.fingerprint),
    /CHANGESET_UNSUPPORTED_MODE/,
  );
});

test("enforces the commit engine file count limit", async (t) => {
  const f = await fixture(t);

  for (let i = 0; i < 51; i++) {
    await writeFile(join(f.directory, `file-${i}.ts`), "export {};");
  }

  const snapshot = await f.snapshot();

  await assert.rejects(
    f.changeset(snapshot.fingerprint),
    /CHANGESET_FILE_LIMIT/,
  );
});

test("enforces the commit engine blob size limit", async (t) => {
  const f = await fixture(t);

  await writeFile(join(f.directory, "large.txt"), "a".repeat(262145));

  const snapshot = await f.snapshot();

  await assert.rejects(
    f.changeset(snapshot.fingerprint),
    /CHANGESET_BLOB_LIMIT/,
  );
});

test("enforces the aggregate JSON payload limit", async (t) => {
  const f = await fixture(t);

  for (let i = 0; i < 5; i++) {
    await writeFile(join(f.directory, `large-${i}.txt`), "a".repeat(250000));
  }

  const snapshot = await f.snapshot();

  await assert.rejects(
    f.changeset(snapshot.fingerprint),
    /CHANGESET_PAYLOAD_LIMIT/,
  );
});
