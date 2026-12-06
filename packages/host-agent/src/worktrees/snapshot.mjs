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

    const original = new Map();

    for (const entry of paths(await run(["ls-files", "--stage", "-z"]))) {
      const separator = entry.indexOf("\t");
      const [mode, sha] = entry.slice(0, separator).split(" ");

      original.set(entry.slice(separator + 1), {
        mode,
        sha,
      });
    }

    let changedFiles = 0;
    let changedBytes = 0;

    for (const path of entries) {
      const before = original.get(path);

      // Existing unsupported paths remain in the base tree.
      // They are never read or staged by this snapshot.
      if (before && !["100644", "100755"].includes(before.mode)) continue;

      try {
        assertSnapshotPath(path);
      } catch (error) {
        if (before) continue;
        throw error;
      }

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
