import {
  lstat,
  realpath,
  readFile,
  writeFile,
  readdir,
} from "node:fs/promises";
import { resolve, relative, sep } from "node:path";
import { createHash } from "node:crypto";

const MAX_BYTES = 256 * 1024;
const reserved = new Set([
  ".git",
  "node_modules",
  ".venv",
  ".orb-trusted-format",
]);

export async function workspacePath(root, path, { missing = false } = {}) {
  if (
    typeof path !== "string" ||
    !path ||
    path.includes("\\") ||
    path.includes("\0")
  )
    throw new Error("Invalid workspace path");
  const parts = path.split("/");
  if (
    parts.some(
      (p) => !p || p === "." || p === ".." || reserved.has(p.toLowerCase()),
    )
  )
    throw new Error("Invalid workspace path");
  const base = await realpath(root);
  let current = base;
  for (const [i, part] of parts.entries()) {
    current = resolve(current, part);
    const rel = relative(base, current);
    if (rel === ".." || rel.startsWith(".." + sep))
      throw new Error("Path outside workspace");
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink())
        throw new Error("Symbolic links are not supported");
    } catch (error) {
      if (!(missing && i === parts.length - 1 && error.code === "ENOENT"))
        throw error;
    }
  }
  return current;
}

const hash = (data) => createHash("sha256").update(data).digest("hex");

async function readText(file) {
  const info = await lstat(file);
  if (!info.isFile() || info.size > MAX_BYTES)
    throw new Error("Unsupported file size or type");
  const data = await readFile(file);
  if (data.length > MAX_BYTES) throw new Error("File too large");
  const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
  if (text.includes("\0")) throw new Error("Binary file");
  return { text, sha256: hash(data) };
}

export async function readWorkspaceFile(root, path, start = 1, count = 100) {
  if (
    !Number.isSafeInteger(start) ||
    start < 1 ||
    !Number.isSafeInteger(count) ||
    count < 1 ||
    count > 500
  )
    throw new Error("Invalid line range");
  const { text, sha256 } = await readText(await workspacePath(root, path));
  const lines = text.split("\n");
  return {
    path,
    sha256,
    totalLines: lines.length,
    start,
    lines: lines.slice(start - 1, start - 1 + count),
  };
}

export async function editWorkspaceFile(
  root,
  path,
  { expectedSha256, search, replacement },
) {
  const file = await workspacePath(root, path);
  const { text, sha256 } = await readText(file);
  if (sha256 !== expectedSha256) throw new Error("File content conflict");
  if (typeof search !== "string" || !search || typeof replacement !== "string")
    throw new Error("Invalid replacement");
  const first = text.indexOf(search);
  if (first < 0 || text.indexOf(search, first + 1) >= 0)
    throw new Error("Expected exactly one match");
  const next =
    text.slice(0, first) + replacement + text.slice(first + search.length);
  if (Buffer.byteLength(next) > MAX_BYTES || next.includes("\0"))
    throw new Error("Invalid output");
  await writeFile(file, next, { flag: "r+" }).then(async () => {
    // writeFile with r+ does not truncate; explicitly truncate to the new byte length.
    const { truncate } = await import("node:fs/promises");
    await truncate(file, Buffer.byteLength(next));
  });
  return { path, sha256: hash(next) };
}

export async function listWorkspaceDirectory(root, path) {
  const dir =
    path === "." ? await realpath(root) : await workspacePath(root, path);
  const entries = (await readdir(dir, { withFileTypes: true }))
    .filter((e) => !reserved.has(e.name.toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    entries: entries.slice(0, 500).map((e) => ({
      name: e.name,
      type: e.isDirectory() ? "directory" : e.isFile() ? "file" : "other",
    })),
    truncated: entries.length > 500,
  };
}

export async function writeWorkspaceFile(
  root,
  path,
  { text, expectedSha256 = null },
) {
  if (
    typeof text !== "string" ||
    Buffer.byteLength(text) > MAX_BYTES ||
    text.includes("\0")
  )
    throw new Error("Invalid output");
  const file = await workspacePath(root, path, { missing: true });
  if (expectedSha256 === null) {
    await writeFile(file, text, { flag: "wx" });
  } else {
    const previous = await readText(file);
    if (previous.sha256 !== expectedSha256)
      throw new Error("File content conflict");
    await writeFile(file, text);
  }
  return { path, sha256: hash(text) };
}

export async function searchWorkspace(root, query, { limit = 100 } = {}) {
  if (
    typeof query !== "string" ||
    !query ||
    query.length > 1024 ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 500
  )
    throw new Error("Invalid search");
  const matches = [];
  const pending = [""];
  let visited = 0;
  let scannedBytes = 0;
  while (pending.length && visited < 5000 && scannedBytes < 16 * 1024 * 1024) {
    const prefix = pending.pop();
    const dir = prefix
      ? await workspacePath(root, prefix)
      : await realpath(root);
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (++visited > 5000) return { matches, truncated: true };
      if (reserved.has(entry.name.toLowerCase()) || entry.isSymbolicLink())
        continue;
      const path = prefix ? prefix + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        pending.push(path);
        continue;
      }
      if (!entry.isFile()) continue;
      let text;
      try {
        ({ text } = await readText(await workspacePath(root, path)));
      } catch {
        continue;
      }
      scannedBytes += Buffer.byteLength(text);
      if (scannedBytes > 16 * 1024 * 1024) return { matches, truncated: true };
      for (const [i, line] of text.split("\n").entries()) {
        const column = line.indexOf(query);
        if (column < 0) continue;
        matches.push({
          path,
          line: i + 1,
          column: column + 1,
          text: line.slice(
            Math.max(0, column - 100),
            column + query.length + 100,
          ),
        });
        if (matches.length >= limit) return { matches, truncated: true };
      }
    }
  }
  return { matches, truncated: pending.length > 0 };
}
