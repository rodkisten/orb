import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  lstatSync,
  copyFileSync,
  chmodSync,
  realpathSync,
  readFileSync,
} from "node:fs";
import { resolve, relative, dirname, isAbsolute } from "node:path";
import { createHash } from "node:crypto";

export function createRepairSnapshot(root, destination) {
  const base = realpathSync(root);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const git = (cwd, args) =>
    execFileSync("git", args, { cwd, env, maxBuffer: 32 * 1024 * 1024 });
  const list = () =>
    [
      ...new Set(
        git(base, [
          "ls-files",
          "-z",
          "--cached",
          "--others",
          "--exclude-standard",
        ])
          .toString()
          .split("\0")
          .filter(Boolean),
      ),
    ].sort();
  const names = list();
  const hash = createHash("sha256");
  const copied = [];

  mkdirSync(destination, { recursive: true, mode: 0o700 });

  for (const name of names) {
    const source = resolve(base, name);
    const rel = relative(base, source);

    if (
      rel === ".." ||
      rel.startsWith("../") ||
      isAbsolute(rel) ||
      rel.split("/").includes(".git")
    )
      throw new Error("Unsafe snapshot path");

    let stat;

    try {
      stat = lstatSync(source);
    } catch (error) {
      if (error.code === "ENOENT") continue;

      throw error;
    }

    if (!stat.isFile() || realpathSync(source) !== source)
      throw new Error("Unsupported snapshot entry: " + name);

    const target = resolve(destination, rel);

    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
    chmodSync(target, stat.mode & 0o777);

    const digest = createHash("sha256")
      .update(readFileSync(target))
      .digest("hex");

    hash.update(JSON.stringify([name, digest, stat.mode & 0o777]));
    copied.push({ source, digest, mode: stat.mode & 0o777 });
  }

  if (JSON.stringify(names) !== JSON.stringify(list()))
    throw new Error("Source file list changed during snapshot");

  for (const entry of copied) {
    if (
      createHash("sha256").update(readFileSync(entry.source)).digest("hex") !==
        entry.digest ||
      (lstatSync(entry.source).mode & 0o777) !== entry.mode
    )
      throw new Error("Source changed during snapshot");
  }

  git(destination, ["init", "--quiet", "--template="]);
  git(destination, ["-c", "core.hooksPath=/dev/null", "add", "-f", "--all"]);

  return { files: copied.length, sha256: hash.digest("hex") };
}
