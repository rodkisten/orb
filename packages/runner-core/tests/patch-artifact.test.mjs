import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { persistPatch } from "../src/patch-artifact.mjs";

const jobId = "12345678-1234-1234-1234-123456789abc";
const repository = "rodkisten/orb";
const baseSha = "a".repeat(40);

async function fixture(fn) {
  const root = await mkdtemp(join(tmpdir(), "orb-patch-"));

  try {
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function input(root, payload = "") {
  return {
    root,
    jobId,
    repository,
    baseSha,
    stream: Readable.from([Buffer.from(payload)]),
  };
}

test("patch identity and checksum are preserved", async () => {
  await fixture(async (root) => {
    const payload = [
      "diff --git a/example.txt b/example.txt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/example.txt",
      "@@ -0,0 +1 @@",
      "+hello",
      "",
    ].join("\n");

    const manifest = await persistPatch(input(root, payload));

    assert.equal(manifest.kind, "git-patch");
    assert.equal(manifest.repository, repository);
    assert.equal(manifest.baseSha, baseSha);
    assert.equal(manifest.filename, "changes.patch");
    assert.equal(manifest.bytes, Buffer.byteLength(payload));
    assert.equal(
      manifest.sha256,
      createHash("sha256").update(payload).digest("hex"),
    );

    assert.equal(
      await readFile(join(root, jobId, "changes.patch"), "utf8"),
      payload,
    );
  });
});

test("empty patch is valid", async () => {
  await fixture(async (root) => {
    const manifest = await persistPatch(input(root));

    assert.equal(manifest.bytes, 0);
  });
});

test("patch rejects mutable revision names", async () => {
  await fixture(async (root) => {
    await assert.rejects(
      persistPatch({ ...input(root), baseSha: "main" }),
      /base SHA/,
    );
  });
});

test("patch rejects invalid repository identity", async () => {
  await fixture(async (root) => {
    await assert.rejects(
      persistPatch({ ...input(root), repository: "../invalid" }),
      /repository/,
    );
  });
});

test("patch rejects oversized payload atomically", async () => {
  await fixture(async (root) => {
    await assert.rejects(
      persistPatch({
        ...input(root, "oversized"),
        maxBytes: 2,
      }),
      /limit/,
    );

    assert.deepEqual(await readdir(root), []);
  });
});

test("patch rejects excessive configured limits", async () => {
  await fixture(async (root) => {
    await assert.rejects(
      persistPatch({
        ...input(root),
        maxBytes: 9 * 1024 * 1024,
      }),
      /limit/,
    );
  });
});

test("published patch cannot be replaced", async () => {
  await fixture(async (root) => {
    await persistPatch(input(root, "original"));

    await assert.rejects(persistPatch(input(root, "replacement")));

    assert.equal(
      await readFile(join(root, jobId, "changes.patch"), "utf8"),
      "original",
    );
  });
});

test("patch rejects malformed repository segments", async () => {
  await fixture(async (root) => {
    for (const repository of [
      "./repo",
      "../repo",
      "owner/.",
      "owner/..",
      "owner/repo/extra",
      "/repo",
      "owner/",
      "owner/repo\\\\file",
      "",
      null,
      42,
    ]) {
      await assert.rejects(
        persistPatch({ ...input(root), repository }),
        /repository/,
        String(repository),
      );
    }

    assert.deepEqual(await readdir(root), []);
  });
});
