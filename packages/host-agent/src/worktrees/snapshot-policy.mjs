import { lstat, realpath, open } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { assertFilePath } from "./files.mjs";

export const snapshotLimits = Object.freeze({
  files: 200,
  fileBytes: 1024 * 1024,
  totalBytes: 16 * 1024 * 1024,
});

const protectedNames = new Set([
  ".git",
  "node_modules",
  ".npmrc",
  ".netrc",
  ".ssh",
  ".aws",
  ".gnupg",
  ".env",
  ".infisical",
  ".orb-write",
]);

export function assertSnapshotPath(path) {
  assertFilePath(path);

  for (const part of path.toLowerCase().split("/")) {
    if (
      protectedNames.has(part) ||
      part.startsWith(".env.") ||
      part.startsWith(".orb-write-") ||
      /\.(pem|key|p12|pfx)$/.test(part)
    ) {
      throw new Error("SNAPSHOT_PROTECTED_PATH");
    }
  }
}

export async function readSnapshotFile(root, path) {
  assertSnapshotPath(path);

  if ((await realpath(root)) !== root) throw new Error("UNSAFE_WORKTREE_ROOT");

  let current = root;
  const parts = path.split("/");

  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index]);

    let metadata;

    try {
      metadata = await lstat(current);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }

    if (metadata.isSymbolicLink()) throw new Error("SNAPSHOT_SYMLINK");

    if (index < parts.length - 1 && !metadata.isDirectory())
      throw new Error("SNAPSHOT_UNSAFE_PARENT");
  }

  const handle = await open(
    current,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );

  try {
    const metadata = await handle.stat();

    if (!metadata.isFile()) throw new Error("SNAPSHOT_NOT_REGULAR_FILE");

    if (metadata.size > snapshotLimits.fileBytes)
      throw new Error("SNAPSHOT_FILE_LIMIT");

    const buffer = Buffer.alloc(snapshotLimits.fileBytes + 1);

    let offset = 0;

    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(
        buffer,
        offset,
        buffer.length - offset,
        offset,
      );

      if (!bytesRead) break;
      offset += bytesRead;
    }

    if (offset > snapshotLimits.fileBytes)
      throw new Error("SNAPSHOT_FILE_LIMIT");

    const content = buffer.subarray(0, offset);

    if (content.includes(0)) throw new Error("SNAPSHOT_BINARY_FILE");

    try {
      new TextDecoder("utf-8", {
        fatal: true,
      }).decode(content);
    } catch {
      throw new Error("SNAPSHOT_INVALID_UTF8");
    }

    return {
      content,
      mode: metadata.mode & 0o100 ? "100755" : "100644",
    };
  } finally {
    await handle.close();
  }
}
