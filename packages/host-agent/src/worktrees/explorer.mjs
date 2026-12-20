import { readdir, lstat, mkdir, realpath, open } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { assertFilePath } from "./files.mjs";

const MAX_ENTRIES = 10000;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_SCAN_BYTES = 16 * 1024 * 1024;

const excluded = new Set([
  ".git",
  "node_modules",
  ".pnpm",
  ".next",
  ".turbo",
  ".cache",
  "coverage",
  "dist",
  "target",
]);

function allowed(name) {
  return (
    !excluded.has(name.toLowerCase()) &&
    !/^\.env(?:\.|$)/i.test(name) &&
    !name.startsWith(".orb-write-")
  );
}

function integer(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error("INVALID_EXPLORER_LIMIT");

  return value;
}

async function directory(root, path = "") {
  if ((await realpath(root)) !== root) throw new Error("UNSAFE_WORKTREE_ROOT");

  if (!path) return root;

  assertFilePath(path);

  let current = root;

  for (const part of path.split("/")) {
    if (!allowed(part)) throw new Error("EXCLUDED_DIRECTORY");

    current = join(current, part);

    const entry = await lstat(current);

    if (entry.isSymbolicLink() || !entry.isDirectory())
      throw new Error("UNSAFE_DIRECTORY");
  }

  return current;
}

async function walk(root, path, depth, limit, visible) {
  const start = await directory(root, path);
  const entries = [];
  let truncated = false;
  let visited = 0;

  async function visit(current, prefix, level) {
    const children = await readdir(current, {
      withFileTypes: true,
    });

    children.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

    for (const child of children) {
      if (++visited > MAX_ENTRIES) {
        truncated = true;
        return;
      }

      if (!allowed(child.name)) continue;

      const relative = prefix ? prefix + "/" + child.name : child.name;

      try {
        assertFilePath(relative);
      } catch {
        continue;
      }

      if (child.isSymbolicLink()) continue;

      if (!(await visible(relative))) continue;

      if (!child.isDirectory() && !child.isFile()) continue;

      if (entries.length >= limit) {
        truncated = true;
        return;
      }

      const absolute = join(current, child.name);
      const stat = await lstat(absolute);

      if (stat.isSymbolicLink()) continue;

      if (!stat.isDirectory() && !stat.isFile()) continue;

      entries.push({
        path: relative,
        type: stat.isDirectory() ? "directory" : "file",
        size: stat.isFile() ? stat.size : null,
      });

      if (stat.isDirectory() && level < depth) {
        await visit(absolute, relative, level + 1);

        if (truncated) return;
      }
    }
  }

  await visit(start, path, 1);

  return { entries, truncated };
}

async function readText(root, path) {
  const parts = path.split("/");
  const name = parts.pop();

  const parent = await directory(root, parts.join("/"));

  const file = join(parent, name);

  const handle = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );

  try {
    const stat = await handle.stat();

    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;

    const buffer = Buffer.alloc(MAX_FILE_BYTES + 1);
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

    if (offset > MAX_FILE_BYTES) return null;

    const bytes = buffer.subarray(0, offset);

    if (bytes.includes(0)) return null;

    try {
      return {
        text: new TextDecoder("utf-8", {
          fatal: true,
        }).decode(bytes),
        size: bytes.length,
      };
    } catch {
      return null;
    }
  } finally {
    await handle.close();
  }
}

export function createExplorer(root, { visible = async () => true } = {}) {
  return {
    async tree({ path = "", depth = 3, limit = 500 } = {}) {
      integer(depth, 1, 12);
      integer(limit, 1, 2000);

      return walk(root, path, depth, limit, visible);
    },

    async mkdir({ path }) {
      assertFilePath(path);

      if ((await realpath(root)) !== root)
        throw new Error("UNSAFE_WORKTREE_ROOT");

      let current = root;

      for (const part of path.split("/")) {
        if (!allowed(part)) throw new Error("EXCLUDED_DIRECTORY");

        current = join(current, part);

        try {
          await mkdir(current, { mode: 0o755 });
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
        }

        const stat = await lstat(current);

        if (stat.isSymbolicLink() || !stat.isDirectory())
          throw new Error("UNSAFE_DIRECTORY");
      }

      return { path, created: true };
    },

    async search({
      query,
      path = "",
      caseSensitive = true,
      limit = 100,
      context = 2,
    }) {
      if (
        typeof query !== "string" ||
        !query ||
        query.length > 512 ||
        /[\r\n]/.test(query) ||
        typeof caseSensitive !== "boolean"
      )
        throw new Error("INVALID_SEARCH_QUERY");

      integer(limit, 1, 200);
      integer(context, 0, 5);

      const inventory = await walk(root, path, 12, MAX_ENTRIES, visible);

      const matches = [];
      let scannedFiles = 0;
      let scannedBytes = 0;
      let truncated = inventory.truncated;

      // Preserve original UTF-16 offsets for case-insensitive
      // searches rather than indexing a transformed string.
      const pattern = new RegExp(
        query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        caseSensitive ? "gu" : "giu",
      );

      scan: for (const entry of inventory.entries) {
        if (entry.type !== "file") continue;
        if (entry.size > MAX_FILE_BYTES) continue;

        if (scannedBytes + entry.size > MAX_SCAN_BYTES) {
          truncated = true;
          break;
        }

        if (!(await visible(entry.path))) continue;

        const file = await readText(root, entry.path);

        if (!file) continue;

        scannedFiles++;
        scannedBytes += file.size;

        const lines = file.text.split("\n");

        for (let i = 0; i < lines.length; i++) {
          pattern.lastIndex = 0;

          for (const match of lines[i].matchAll(pattern)) {
            if (matches.length >= limit) {
              truncated = true;
              break scan;
            }

            matches.push({
              path: entry.path,
              line: i + 1,
              column: match.index + 1,
              text: lines[i].slice(0, 2000),
              context: lines
                .slice(Math.max(0, i - context), i + context + 1)
                .map((text, index) => ({
                  line: Math.max(0, i - context) + index + 1,
                  text: text.slice(0, 500),
                })),
            });
          }
        }
      }

      return {
        matches,
        scannedFiles,
        scannedBytes,
        truncated,
      };
    },
  };
}

export function snapshotHash(baseSha, treeSha) {
  return createHash("sha256")
    .update("orb-worktree-snapshot-v1\0")
    .update(baseSha)
    .update("\0")
    .update(treeSha)
    .digest("hex");
}
