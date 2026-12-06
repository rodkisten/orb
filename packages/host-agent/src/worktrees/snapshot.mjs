import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertSha } from "./git.mjs";
import { snapshotHash } from "./explorer.mjs";

const exec = promisify(execFile);

export async function createSnapshot(directory, baseSha) {
  assertSha(baseSha);

  const temporary = await mkdtemp(join(tmpdir(), "orb-snapshot-"));

  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    LANG: "C.UTF-8",
    GIT_TERMINAL_PROMPT: "0",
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

    return stdout.trim();
  }

  try {
    const head = await run(["rev-parse", "HEAD"]);

    if (head !== baseSha) throw new Error("WORKTREE_BASE_CHANGED");

    // Never mutate the session's actual Git index.
    await run(["read-tree", baseSha]);
    await run(["add", "-A", "--", "."]);

    const treeSha = await run(["write-tree"]);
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
