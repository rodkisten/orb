import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAX_BYTES = 8 * 1024 * 1024;

function git(cwd, args, env, maxBytes = MAX_BYTES) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "/usr/bin/git",
      ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args],
      {
        cwd,
        env,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    const chunks = [];
    let bytes = 0;
    let exceeded = false;

    child.stdout.on("data", (chunk) => {
      if (exceeded) return;

      bytes += chunk.length;

      if (bytes > maxBytes) {
        exceeded = true;
        child.kill("SIGKILL");
        return;
      }

      chunks.push(chunk);
    });

    child.stderr.resume();

    child.once("error", reject);

    child.once("close", (code) => {
      if (exceeded) return reject(new Error("Patch limit exceeded"));

      if (code !== 0) return reject(new Error("Git patch generation failed"));

      resolve(Buffer.concat(chunks));
    });
  });
}

export async function generatePatch({ cwd, baseSha, maxBytes = MAX_BYTES }) {
  if (!/^[a-f0-9]{40}$/.test(baseSha ?? ""))
    throw new Error("Immutable base SHA required");

  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_BYTES)
    throw new Error("Invalid patch limit");

  const temporary = await mkdtemp(join(tmpdir(), "orb-patch-index-"));

  const env = {
    PATH: "/usr/bin:/bin",
    HOME: temporary,
    LANG: "C",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_INDEX_FILE: join(temporary, "index"),
  };

  try {
    await git(cwd, ["read-tree", baseSha], env);

    await git(
      cwd,
      [
        "add",
        "-A",
        "--",
        ".",
        ":(exclude,glob)**/node_modules/**",
        ":(exclude,glob)**/.venv/**",
        ":(exclude,glob).orb-trusted-format/**",
      ],
      env,
    );

    return await git(
      cwd,
      [
        "diff",
        "--cached",
        "--binary",
        "--full-index",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--no-renames",
        baseSha,
        "--",
      ],
      env,
      maxBytes,
    );
  } finally {
    await rm(temporary, {
      recursive: true,
      force: true,
    });
  }
}
