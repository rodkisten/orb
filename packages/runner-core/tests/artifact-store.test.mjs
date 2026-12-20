import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { createHash } from "node:crypto";
import { persistArtifact } from "../src/artifact-store.mjs";

const jobId = "12345678-1234-1234-1234-123456789abc";
test("artifact publication is bounded, hashed and atomic", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-artifact-"));
  try {
    const payload = Buffer.from("artifact");
    const manifest = await persistArtifact({
      root,
      jobId,
      stream: Readable.from([payload]),
    });
    assert.equal(
      manifest.sha256,
      createHash("sha256").update(payload).digest("hex"),
    );
    assert.equal(manifest.bytes, payload.length);
    assert.deepEqual(
      await readFile(join(root, jobId, "artifact.tar")),
      payload,
    );
    await assert.rejects(
      persistArtifact({ root, jobId, stream: Readable.from(["replacement"]) }),
    );
    await assert.rejects(
      persistArtifact({
        root,
        jobId: "bad/path",
        stream: Readable.from(["x"]),
      }),
    );
    await assert.rejects(
      persistArtifact({
        root,
        jobId: "22345678-1234-1234-1234-123456789abc",
        stream: Readable.from(["large"]),
        maxBytes: 1,
      }),
      /limit/,
    );
    assert.deepEqual(await readdir(root), [jobId]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
