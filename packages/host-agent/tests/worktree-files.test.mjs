import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  symlink,
  rm,
  chmod,
  stat,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createFileEngine,
  contentHash,
  assertFilePath,
  applyReplacements,
} from "../src/worktrees/files.mjs";

async function fixture(action) {
  const root = await mkdtemp(join(tmpdir(), "orb-files-"));

  try {
    await action(root, createFileEngine(root));
  } finally {
    await rm(root, {
      recursive: true,
      force: true,
    });
  }
}

test("rejects traversal and Git metadata paths", () => {
  for (const path of [
    "../secret",
    "/etc/passwd",
    "src/../../secret",
    ".git/config",
    "src/.git",
    "src//index.ts",
    "node_modules/example",
    ".env",
    ".env.production",
    "src\\index.ts",
  ]) {
    assert.throws(() => assertFilePath(path));
  }
});

test("reads numbered lines and complete file hash", async () => {
  await fixture(async (root, files) => {
    const content = "one\ntwo\nthree\n";

    await writeFile(join(root, "a.ts"), content);

    const result = await files.read({
      path: "a.ts",
      startLine: 2,
      lineCount: 1,
    });

    assert.equal(result.hash, contentHash(content));
    assert.deepEqual(result.lines, [{ line: 2, text: "two" }]);
  });
});

test("creates files without overwriting existing files", async () => {
  await fixture(async (root, files) => {
    await files.write({
      path: "a.ts",
      content: "first",
      expectedHash: null,
    });

    await assert.rejects(
      files.write({
        path: "a.ts",
        content: "second",
        expectedHash: null,
      }),
      /FILE_ALREADY_EXISTS/,
    );

    assert.equal(await readFile(join(root, "a.ts"), "utf8"), "first");
  });
});

test("rejects stale writes and preserves permissions", async () => {
  await fixture(async (root, files) => {
    const path = join(root, "script.sh");

    await writeFile(path, "old");
    await chmod(path, 0o755);

    await files.write({
      path: "script.sh",
      content: "new",
      expectedHash: contentHash("old"),
    });

    await assert.rejects(
      files.write({
        path: "script.sh",
        content: "stale",
        expectedHash: contentHash("old"),
      }),
      /FILE_VERSION_CONFLICT/,
    );

    assert.equal((await stat(path)).mode & 0o777, 0o755);

    assert.equal(await readFile(path, "utf8"), "new");
  });
});

test("applies exact sequential replacements", () => {
  assert.equal(
    applyReplacements("const value = 1;", [
      { search: "1", replacement: "2" },
      { search: "value", replacement: "count" },
    ]),
    "const count = 2;",
  );

  assert.throws(
    () => applyReplacements("aaa", [{ search: "aa", replacement: "b" }]),
    /AMBIGUOUS_REPLACEMENT/,
  );
});

test("failed patches leave the original file intact", async () => {
  await fixture(async (root, files) => {
    await writeFile(join(root, "a.ts"), "first");

    await assert.rejects(
      files.patch({
        path: "a.ts",
        expectedHash: contentHash("first"),
        replacements: [
          { search: "first", replacement: "second" },
          { search: "missing", replacement: "third" },
        ],
      }),
      /REPLACEMENT_NOT_FOUND/,
    );

    assert.equal(await readFile(join(root, "a.ts"), "utf8"), "first");
  });
});

test("rejects symlinks in files and parent directories", async () => {
  await fixture(async (root, files) => {
    await mkdir(join(root, "src"));

    await writeFile(join(root, "src", "a.ts"), "original");

    await symlink(join(root, "src", "a.ts"), join(root, "alias.ts"));

    await symlink(join(root, "src"), join(root, "alias"));

    for (const path of ["alias.ts", "alias/a.ts"]) {
      await assert.rejects(files.read({ path }), /SYMLINK_NOT_ALLOWED/);
    }
  });
});

test("rejects binary and oversized files", async () => {
  await fixture(async (root, files) => {
    await writeFile(join(root, "binary"), Buffer.from([0, 1, 2]));

    await writeFile(join(root, "large"), Buffer.alloc(256 * 1024 + 1, 65));

    await assert.rejects(
      files.read({ path: "binary" }),
      /BINARY_FILE_NOT_SUPPORTED/,
    );

    await assert.rejects(files.read({ path: "large" }), /FILE_TOO_LARGE/);
  });
});

test("moves and deletes only the expected version", async () => {
  await fixture(async (root, files) => {
    await writeFile(join(root, "a.ts"), "content");
    await writeFile(join(root, "b.ts"), "existing");

    const hash = contentHash("content");

    await assert.rejects(
      files.move({
        path: "a.ts",
        destination: "b.ts",
        expectedHash: hash,
      }),
    );

    await files.move({
      path: "a.ts",
      destination: "c.ts",
      expectedHash: hash,
    });

    await assert.rejects(
      files.delete({
        path: "c.ts",
        expectedHash: contentHash("stale"),
      }),
      /FILE_VERSION_CONFLICT/,
    );

    await files.delete({
      path: "c.ts",
      expectedHash: hash,
    });

    assert.equal(await readFile(join(root, "b.ts"), "utf8"), "existing");

    await assert.rejects(readFile(join(root, "c.ts")), { code: "ENOENT" });
  });
});
