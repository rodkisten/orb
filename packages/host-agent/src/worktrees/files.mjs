import { createHash, randomUUID } from "node:crypto";
import { lstat, open, realpath, rename, link, unlink } from "node:fs/promises";
import { constants } from "node:fs";
import { join, dirname, isAbsolute } from "node:path";

const MAX_BYTES = 256 * 1024;

export function contentHash(content) {
  return createHash("sha256").update(content).digest("hex");
}

export function assertFilePath(path) {
  if (
    typeof path !== "string" ||
    !path ||
    path.length > 512 ||
    isAbsolute(path) ||
    /[\\:\x00-\x1f\x7f]/.test(path) ||
    path
      .split("/")
      .some(
        (part) =>
          !part ||
          part === "." ||
          part === ".." ||
          part.toLowerCase() === ".git" ||
          part.toLowerCase() === "node_modules" ||
          /^\.env(?:\.|$)/i.test(part),
      )
  ) {
    throw new Error("UNSAFE_FILE_PATH");
  }

  return path;
}

async function metadata(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function resolveFile(root, path) {
  assertFilePath(path);

  if ((await realpath(root)) !== root) throw new Error("UNSAFE_WORKTREE_ROOT");

  const parts = path.split("/");
  let current = root;

  for (let i = 0; i < parts.length; i++) {
    current = join(current, parts[i]);

    const entry = await metadata(current);
    const last = i === parts.length - 1;

    if (!entry) {
      if (!last) throw new Error("PARENT_DIRECTORY_NOT_FOUND");
      return current;
    }

    if (entry.isSymbolicLink()) throw new Error("SYMLINK_NOT_ALLOWED");

    if (!last && !entry.isDirectory())
      throw new Error("INVALID_PARENT_DIRECTORY");

    if (last && !entry.isFile()) throw new Error("NOT_REGULAR_FILE");
  }

  return current;
}

function decodeText(buffer) {
  if (buffer.includes(0)) throw new Error("BINARY_FILE_NOT_SUPPORTED");

  return new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  }).decode(buffer);
}

async function readBounded(file) {
  const handle = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );

  try {
    const stat = await handle.stat();

    if (!stat.isFile()) throw new Error("NOT_REGULAR_FILE");

    if (stat.size > MAX_BYTES) throw new Error("FILE_TOO_LARGE");

    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let offset = 0;

    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(
        buffer,
        offset,
        buffer.length - offset,
        null,
      );

      if (!bytesRead) break;
      offset += bytesRead;
    }

    if (offset > MAX_BYTES) throw new Error("FILE_TOO_LARGE");

    const bytes = buffer.subarray(0, offset);

    return {
      content: decodeText(bytes),
      hash: contentHash(bytes),
      size: bytes.length,
      mode: stat.mode & 0o777,
    };
  } finally {
    await handle.close();
  }
}

async function verifyExpected(file, expectedHash) {
  if (expectedHash === null) {
    if (await metadata(file)) throw new Error("FILE_ALREADY_EXISTS");

    return null;
  }

  if (!/^[a-f0-9]{64}$/.test(expectedHash ?? ""))
    throw new Error("EXPECTED_HASH_REQUIRED");

  const previous = await readBounded(file);

  if (previous.hash !== expectedHash) throw new Error("FILE_VERSION_CONFLICT");

  return previous;
}

function encodeContent(content) {
  if (typeof content !== "string") throw new Error("INVALID_CONTENT");

  const bytes = Buffer.from(content, "utf8");

  if (bytes.length > MAX_BYTES) throw new Error("FILE_TOO_LARGE");

  decodeText(bytes);
  return bytes;
}

async function atomicWrite(file, bytes, expectedHash) {
  const previous = await verifyExpected(file, expectedHash);

  const temp = join(dirname(file), ".orb-write-" + randomUUID());

  let handle;

  try {
    handle = await open(temp, "wx", previous?.mode ?? 0o644);

    await handle.writeFile(bytes);

    if (previous) await handle.chmod(previous.mode);

    await handle.sync();
    await handle.close();
    handle = undefined;

    await verifyExpected(file, expectedHash);

    if (expectedHash === null) {
      // Atomic creation without replacing an existing file.
      await link(temp, file);
    } else {
      await rename(temp, file);
    }
  } finally {
    await handle?.close();

    await unlink(temp).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
  }

  return {
    hash: contentHash(bytes),
    size: bytes.length,
  };
}

export function applyReplacements(content, replacements) {
  if (
    !Array.isArray(replacements) ||
    replacements.length < 1 ||
    replacements.length > 50
  )
    throw new Error("INVALID_REPLACEMENTS");

  let result = content;

  for (const edit of replacements) {
    if (
      typeof edit?.search !== "string" ||
      !edit.search ||
      typeof edit.replacement !== "string" ||
      edit.search.length > 65536 ||
      edit.replacement.length > 65536
    )
      throw new Error("INVALID_REPLACEMENT");

    const first = result.indexOf(edit.search);

    if (first < 0) throw new Error("REPLACEMENT_NOT_FOUND");

    if (result.indexOf(edit.search, first + 1) >= 0)
      throw new Error("AMBIGUOUS_REPLACEMENT");

    result =
      result.slice(0, first) +
      edit.replacement +
      result.slice(first + edit.search.length);

    encodeContent(result);
  }

  return result;
}

export function createFileEngine(root) {
  return {
    async read({ path, startLine = 1, lineCount = 200 }) {
      if (
        !Number.isSafeInteger(startLine) ||
        startLine < 1 ||
        !Number.isSafeInteger(lineCount) ||
        lineCount < 1 ||
        lineCount > 500
      )
        throw new Error("INVALID_LINE_RANGE");

      const file = await resolveFile(root, path);
      const result = await readBounded(file);
      const lines = result.content.split("\n");

      return {
        path,
        hash: result.hash,
        size: result.size,
        totalLines: lines.length,
        startLine,
        lines: lines
          .slice(startLine - 1, startLine - 1 + lineCount)
          .map((text, index) => ({
            line: startLine + index,
            text,
          })),
      };
    },

    async write({ path, content, expectedHash }) {
      const file = await resolveFile(root, path);

      return {
        path,
        ...(await atomicWrite(file, encodeContent(content), expectedHash)),
      };
    },

    async patch({ path, replacements, expectedHash }) {
      if (expectedHash === null) throw new Error("EXPECTED_HASH_REQUIRED");

      const file = await resolveFile(root, path);
      const previous = await verifyExpected(file, expectedHash);

      const content = applyReplacements(previous.content, replacements);

      return {
        path,
        ...(await atomicWrite(file, encodeContent(content), expectedHash)),
      };
    },

    async delete({ path, expectedHash }) {
      if (expectedHash === null) throw new Error("EXPECTED_HASH_REQUIRED");

      const file = await resolveFile(root, path);

      await verifyExpected(file, expectedHash);
      await unlink(file);

      return { path, deleted: true };
    },

    async move({ path, destination, expectedHash }) {
      if (expectedHash === null) throw new Error("EXPECTED_HASH_REQUIRED");

      const source = await resolveFile(root, path);
      const target = await resolveFile(root, destination);

      await verifyExpected(source, expectedHash);

      // Never overwrite the destination.
      await link(source, target);

      try {
        await unlink(source);
      } catch (error) {
        // Preserve both copies if removal fails.
        throw new Error("MOVE_INCOMPLETE", {
          cause: error,
        });
      }

      return {
        path,
        destination,
        hash: expectedHash,
      };
    },
  };
}
