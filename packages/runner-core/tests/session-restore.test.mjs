import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
  existsSync,
} from "node:fs";

import { tmpdir } from "node:os";
import { join } from "node:path";

import { restoreSessionCheckpoint } from "../src/session-restore.mjs";

import { generatePatch } from "../src/patch-generator.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "orb-session-restore-test-"));

  t.after(() =>
    rmSync(root, {
      recursive: true,
      force: true,
    }),
  );

  const source = join(root, "source");
  const target = join(root, "target");

  const git = (cwd, ...args) =>
    execFileSync("/usr/bin/git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();

  git(root, "init", source);

  git(source, "config", "user.name", "Orb Test");
  git(source, "config", "user.email", "test@example.invalid");

  writeFileSync(join(source, "tracked.txt"), "original\n");
  writeFileSync(join(source, "delete.txt"), "remove me\n");
  writeFileSync(join(source, ".gitignore"), "cache/\n");

  git(source, "add", ".");
  git(source, "commit", "-m", "base");

  const baseSha = git(source, "rev-parse", "HEAD");

  git(root, "clone", source, target);

  const checkpoint = (payload) => ({
    base_sha: baseSha,
    bytes: payload.length,
    sha256: createHash("sha256").update(payload).digest("hex"),
    payload,
  });

  const restore = (payload, overrides = {}) =>
    restoreSessionCheckpoint({
      cwd: target,
      baseSha,
      checkpoint: {
        ...checkpoint(payload),
        ...overrides,
      },
    });

  return {
    source,
    target,
    baseSha,
    git,
    checkpoint,
    restore,
    generate: () =>
      generatePatch({
        cwd: source,
        baseSha,
      }),
  };
}

test("restores modified tracked files", async (t) => {
  const f = fixture(t);

  writeFileSync(join(f.source, "tracked.txt"), "updated\n");

  const result = await f.restore(await f.generate());

  assert.equal(result.restored, true);
  assert.equal(result.changedFiles, 1);

  assert.equal(
    readFileSync(join(f.target, "tracked.txt"), "utf8"),
    "updated\n",
  );
});

test("restores new files", async (t) => {
  const f = fixture(t);

  writeFileSync(join(f.source, "new.txt"), "new content\n");

  await f.restore(await f.generate());

  assert.equal(
    readFileSync(join(f.target, "new.txt"), "utf8"),
    "new content\n",
  );
});

test("restores file deletions", async (t) => {
  const f = fixture(t);

  rmSync(join(f.source, "delete.txt"));

  await f.restore(await f.generate());

  assert.equal(existsSync(join(f.target, "delete.txt")), false);
});

test("restores binary content exactly", async (t) => {
  const f = fixture(t);

  const binary = Buffer.from([0, 255, 1, 2, 0, 128, 32, 0]);

  writeFileSync(join(f.source, "binary.dat"), binary);

  await f.restore(await f.generate());

  assert.deepEqual(readFileSync(join(f.target, "binary.dat")), binary);
});

test("restores empty checkpoints", async (t) => {
  const f = fixture(t);

  const result = await f.restore(Buffer.alloc(0));

  assert.equal(result.bytes, 0);
  assert.equal(result.changedFiles, 0);
});

test("rejects invalid checkpoint checksum", async (t) => {
  const f = fixture(t);

  await assert.rejects(
    f.restore(Buffer.alloc(0), {
      sha256: "0".repeat(64),
    }),
    /Checkpoint integrity mismatch/,
  );
});

test("rejects incorrect checkpoint size", async (t) => {
  const f = fixture(t);

  await assert.rejects(
    f.restore(Buffer.alloc(0), { bytes: 1 }),
    /Checkpoint integrity mismatch/,
  );
});

test("rejects checkpoint from another base", async (t) => {
  const f = fixture(t);

  await assert.rejects(
    f.restore(Buffer.alloc(0), {
      base_sha: "b".repeat(40),
    }),
    /Checkpoint base SHA mismatch/,
  );
});

test("rejects oversized checkpoint", async (t) => {
  const f = fixture(t);

  await assert.rejects(
    f.restore(Buffer.alloc(8 * 1024 * 1024 + 1)),
    /Checkpoint size limit exceeded/,
  );
});

test("rejects malformed patches", async (t) => {
  const f = fixture(t);

  await assert.rejects(
    f.restore(Buffer.from("invalid patch")),
    /Invalid Git patch/,
  );
});

test("rejects workspace at another revision", async (t) => {
  const f = fixture(t);

  f.git(f.target, "config", "user.name", "Orb Test");
  f.git(f.target, "config", "user.email", "test@example.invalid");

  f.git(f.target, "commit", "--allow-empty", "-m", "another revision");

  await assert.rejects(
    f.restore(Buffer.alloc(0)),
    /Workspace base SHA mismatch/,
  );
});

test("rejects workspace with tracked modifications", async (t) => {
  const f = fixture(t);

  writeFileSync(join(f.target, "tracked.txt"), "local changes\n");

  await assert.rejects(
    f.restore(Buffer.alloc(0)),
    /Workspace contains tracked changes/,
  );
});

test("does not modify the Git index", async (t) => {
  const f = fixture(t);

  writeFileSync(join(f.source, "tracked.txt"), "updated\n");

  await f.restore(await f.generate());

  assert.equal(f.git(f.target, "diff", "--cached", "--name-only"), "");
});

test("reconstructed workspace generates equivalent patch", async (t) => {
  const f = fixture(t);

  writeFileSync(join(f.source, "tracked.txt"), "updated\n");

  writeFileSync(join(f.source, "new.txt"), "new content\n");

  rmSync(join(f.source, "delete.txt"));

  const original = await f.generate();

  await f.restore(original);

  const reconstructed = await generatePatch({
    cwd: f.target,
    baseSha: f.baseSha,
  });

  assert.deepEqual(reconstructed, original);
});
