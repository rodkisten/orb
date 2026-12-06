import { resourceLimits } from "./resource-guard.mjs";
import { lstat, readlink, realpath } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertSha } from "./git.mjs";
import { snapshotHash } from "./explorer.mjs";
import {
  assertSnapshotPath,
  readSnapshotFile,
  snapshotLimits,
} from "./snapshot-policy.mjs";

const exec = promisify(execFile);

export async function createSnapshot(directory, baseSha) {
  assertSha(baseSha);

  const temporary = await mkdtemp(join(tmpdir(), "orb-snapshot-"));

  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    LANG: "C.UTF-8",
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_INDEX_FILE: join(temporary, "index"),
  };

  async function run(args) {
    const { stdout } = await exec(
      "git",
      [
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "submodule.recurse=false",
        "-C",
        directory,
        ...args,
      ],
      {
        env,
        timeout: 30000,
        maxBuffer: 4 * 1024 * 1024,
      },
    );

    return stdout;
  }

  const paths = (output) => output.split("\0").filter(Boolean);

  try {
    const head = (await run(["rev-parse", "HEAD"])).trim();

    if (head !== baseSha) throw new Error("WORKTREE_BASE_CHANGED");

    await run(["read-tree", baseSha]);

    // Enumerate tracked paths from the immutable base.
    // Never invoke git add or repository content filters.
    const tracked = paths(await run(["ls-files", "-z"]));

    const untracked = paths(
      await run(["ls-files", "--others", "--exclude-standard", "-z"]),
    );

    const entries = new Set([...tracked, ...untracked]);

    if (entries.size > resourceLimits.snapshotEntries)
      throw new Error("SNAPSHOT_ENTRY_LIMIT");

    let scannedBytes = 0;

    const original = new Map();

    for (const entry of paths(await run(["ls-files", "--stage", "-z"]))) {
      const separator = entry.indexOf("\t");
      const [mode, sha] = entry.slice(0, separator).split(" ");

      original.set(entry.slice(separator + 1), {
        mode,
        sha,
      });
    }

    async function rawEntry(path) {
      let current = directory;
      const parts = path.split("/");

      if ((await realpath(directory)) !== directory)
        throw new Error("UNSAFE_WORKTREE_ROOT");

      for (let index = 0; index < parts.length; index++) {
        current = join(current, parts[index]);

        let metadata;

        try {
          metadata = await lstat(current);
        } catch (error) {
          if (error.code === "ENOENT") return null;
          throw error;
        }

        if (index < parts.length - 1) {
          if (!metadata.isDirectory() || metadata.isSymbolicLink())
            throw new Error("SNAPSHOT_UNSAFE_PARENT");

          continue;
        }

        if (metadata.isSymbolicLink()) {
          const blob = join(temporary, "symlink");

          await writeFile(
            blob,
            await readlink(current, {
              encoding: "buffer",
            }),
          );

          return {
            mode: "120000",
            sha: (
              await run(["hash-object", "--no-filters", "--", blob])
            ).trim(),
          };
        }

        if (!metadata.isFile()) throw new Error("SNAPSHOT_UNSUPPORTED_ENTRY");

        scannedBytes += metadata.size;

        if (scannedBytes > resourceLimits.snapshotScanBytes)
          throw new Error("SNAPSHOT_SCAN_LIMIT");

        return {
          mode: metadata.mode & 0o100 ? "100755" : "100644",
          sha: (
            await run(["hash-object", "--no-filters", "--", current])
          ).trim(),
        };
      }

      return null;
    }

    let changedFiles = 0;
    let changedBytes = 0;

    for (const path of entries) {
      const before = original.get(path);

      const actual = await rawEntry(path);

      if (
        before &&
        actual &&
        before.sha === actual.sha &&
        before.mode === actual.mode
      )
        continue;

      if (before && !["100644", "100755"].includes(before.mode))
        throw new Error("SNAPSHOT_UNSUPPORTED_CHANGE");

      assertSnapshotPath(path);

      const file = await readSnapshotFile(directory, path);

      if (!file) {
        if (before) {
          changedFiles++;

          if (changedFiles > snapshotLimits.files)
            throw new Error("SNAPSHOT_CHANGE_LIMIT");

          await run(["update-index", "--force-remove", "--", path]);
        }

        continue;
      }

      const blob = join(temporary, "blob");

      await writeFile(blob, file.content, {
        mode: 0o600,
      });

      const sha = (
        await run(["hash-object", "--no-filters", "--", blob])
      ).trim();

      if (before?.sha === sha && before?.mode === file.mode) continue;

      changedFiles++;
      changedBytes += file.content.length;

      if (changedFiles > snapshotLimits.files)
        throw new Error("SNAPSHOT_CHANGE_LIMIT");

      if (changedBytes > snapshotLimits.totalBytes)
        throw new Error("SNAPSHOT_TOTAL_LIMIT");

      const storedSha = (
        await run(["hash-object", "-w", "--no-filters", "--", blob])
      ).trim();

      if (!actual || actual.sha !== sha || actual.mode !== file.mode)
        throw new Error("SNAPSHOT_CONCURRENT_CHANGE");

      if (storedSha !== sha) throw new Error("SNAPSHOT_BLOB_MISMATCH");

      await run([
        "update-index",
        "--add",
        "--cacheinfo",
        file.mode + "," + sha + "," + path,
      ]);
    }

    const treeSha = (await run(["write-tree"])).trim();

    assertSha(treeSha);

    return {
      baseSha,
      treeSha,
      fingerprint: snapshotHash(baseSha, treeSha),
    };
  } finally {
    await rm(temporary, {
      recursive: true,
      force: true,
    });
  }
}
