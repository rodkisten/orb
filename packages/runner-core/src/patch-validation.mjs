import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAX_BYTES = 8 * 1024 * 1024;

const reserved = new Set([
  ".git",
  ".orb-trusted-format",
  "node_modules",
  ".venv",
]);

export function validatePatchPath(path) {
  if (
    typeof path !== "string" ||
    !path.length ||
    path.startsWith("/") ||
    /^[A-Za-z]:/.test(path) ||
    /[\x00-\x1f\x7f\\]/.test(path)
  )
    throw new Error("Unsafe patch path");

  const segments = path.split("/");

  if (
    segments.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        reserved.has(part.toLowerCase()),
    )
  )
    throw new Error("Unsafe patch path");

  return path;
}

function parseNumstat(output) {
  const records = output.toString("utf8").split("\0");
  const files = [];

  for (let i = 0; i < records.length; i++) {
    const record = records[i];

    if (!record) continue;

    const match = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(record);

    if (!match) throw new Error("Invalid patch statistics");

    const [, added, deleted, path] = match;

    if (!path) throw new Error("Unsupported patch rename record");

    files.push({
      path: validatePatchPath(path),
      added: added === "-" ? null : Number(added),
      deleted: deleted === "-" ? null : Number(deleted),
      binary: added === "-" || deleted === "-",
    });
  }

  return files;
}

export async function validatePatch(payload) {
  if (!Buffer.isBuffer(payload)) throw new Error("Patch must be a buffer");

  if (payload.length > MAX_BYTES) throw new Error("Patch limit exceeded");

  if (!payload.length) return { files: [], changedFiles: 0 };

  const directory = await mkdtemp(join(tmpdir(), "orb-patch-validation-"));

  try {
    const output = await new Promise((resolve, reject) => {
      const child = execFile(
        "/usr/bin/git",
        ["-c", "core.hooksPath=/dev/null", "apply", "--numstat", "-z", "-"],
        {
          cwd: directory,
          env: {
            PATH: "/usr/bin:/bin",
            HOME: directory,
            LANG: "C",
            GIT_CONFIG_NOSYSTEM: "1",
            GIT_CONFIG_GLOBAL: "/dev/null",
            GIT_CEILING_DIRECTORIES: directory,
          },
          encoding: "buffer",
          timeout: 5000,
          maxBuffer: MAX_BYTES,
        },
        (error, stdout) => {
          if (error) reject(new Error("Invalid Git patch"));
          else resolve(stdout);
        },
      );

      child.stdin.on("error", () => {});
      child.stdin.end(payload);
    });

    const files = parseNumstat(output);

    if (!files.length) throw new Error("Invalid Git patch");

    return {
      files,
      changedFiles: files.length,
    };
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
}
