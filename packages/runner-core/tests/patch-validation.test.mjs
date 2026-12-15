import { test } from "node:test";
import assert from "node:assert/strict";
import { validatePatch, validatePatchPath } from "../src/patch-validation.mjs";

function newFile(path) {
  return Buffer.from(
    [
      `diff --git a/${path} b/${path}`,
      "new file mode 100644",
      "--- /dev/null",
      `+++ b/${path}`,
      "@@ -0,0 +1 @@",
      "+hello",
      "",
    ].join("\n"),
  );
}

test("valid patch exposes structured file statistics", async () => {
  const result = await validatePatch(newFile("src/example.ts"));

  assert.equal(result.changedFiles, 1);

  assert.deepEqual(result.files, [
    {
      path: "src/example.ts",
      added: 1,
      deleted: 0,
      binary: false,
    },
  ]);
});

test("empty patch is valid", async () => {
  assert.deepEqual(await validatePatch(Buffer.alloc(0)), {
    files: [],
    changedFiles: 0,
  });
});

test("arbitrary command output is not a patch", async () => {
  await assert.rejects(
    validatePatch(Buffer.from("hello from pnpm\n")),
    /Invalid Git patch/,
  );
});

test("truncated patch is rejected", async () => {
  const patch = newFile("example.txt");

  await assert.rejects(
    validatePatch(patch.subarray(0, patch.length - 7)),
    /Invalid Git patch/,
  );
});

test("unsafe paths are rejected", () => {
  for (const path of [
    "../outside",
    "src/../../outside",
    "/etc/example",
    "C:/example",
    ".git/config",
    "nested/.git/config",
    ".GIT/config",
    "node_modules/package/index.js",
    "nested/.venv/bin/python",
    ".orb-trusted-format/tool.mjs",
    "src//example.ts",
    "src/./example.ts",
    "src\\example.ts",
    "src/\nexample.ts",
  ]) {
    assert.throws(() => validatePatchPath(path), /Unsafe patch path/, path);
  }
});

test("ordinary Unicode paths remain valid", () => {
  for (const path of [
    "src/index.ts",
    "docs/introdução.md",
    "docs/my file.md",
    ".github/workflows/ci.yml",
    "src/.env.example",
  ]) {
    assert.equal(validatePatchPath(path), path);
  }
});

test("patch targeting reserved metadata is rejected", async () => {
  await assert.rejects(
    validatePatch(newFile(".git/config")),
    /Unsafe patch path|Invalid Git patch/,
  );
});

test("oversized patch is rejected before parsing", async () => {
  await assert.rejects(
    validatePatch(Buffer.alloc(8 * 1024 * 1024 + 1)),
    /limit exceeded/,
  );
});
