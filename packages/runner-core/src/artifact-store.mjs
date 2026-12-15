import { createHash } from "node:crypto";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Store an opaque artifact stream; never extract untrusted archives on the host.
export async function persistArtifact({
  root,
  jobId,
  stream,
  maxBytes = 64 * 1024 * 1024,
  kind = "archive",
  repository,
  baseSha,
}) {
  if (!["archive", "git-patch"].includes(kind))
    throw new Error("Invalid artifact kind");

  if (kind === "git-patch") {
    if (
      typeof repository !== "string" ||
      !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) ||
      repository.split("/").some((part) => part === "." || part === "..")
    )
      throw new Error("Invalid patch repository");

    if (!/^[a-f0-9]{40}$/.test(baseSha ?? ""))
      throw new Error("Invalid patch base SHA");

    if (maxBytes > 8 * 1024 * 1024) throw new Error("Invalid patch limit");
  }

  const filename = kind === "git-patch" ? "changes.patch" : "artifact.tar";
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(jobId))
    throw new Error("Invalid job ID");
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes <= 0 ||
    maxBytes > 512 * 1024 * 1024
  )
    throw new Error("Invalid artifact limit");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const stage = await mkdtemp(join(root, ".artifact-"));
  const hash = createHash("sha256");
  let bytes = 0;
  try {
    await pipeline(
      stream,
      new Transform({
        transform(chunk, encoding, callback) {
          bytes += chunk.length;
          if (bytes > maxBytes)
            return callback(new Error("Artifact limit exceeded"));
          hash.update(chunk);
          callback(null, chunk);
        },
      }),
      createWriteStream(join(stage, filename), {
        flags: "wx",
        mode: 0o600,
      }),
    );
    const manifest = {
      version: 1,
      jobId,
      ...(kind === "git-patch" ? { kind, repository, baseSha, filename } : {}),
      bytes,
      sha256: hash.digest("hex"),
      createdAt: new Date().toISOString(),
    };
    await writeFile(
      join(stage, "manifest.json"),
      JSON.stringify(manifest) + "\n",
      {
        flag: "wx",
        mode: 0o600,
      },
    );
    // A published directory is never replaced by another completed artifact.
    await rename(stage, join(root, jobId));
    return manifest;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
