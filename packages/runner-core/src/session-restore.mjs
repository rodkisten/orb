import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validatePatch } from "./patch-validation.mjs";

const MAX_BYTES = 8 * 1024 * 1024;

function git(cwd, args, env, payload) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "/usr/bin/git",
      ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", ...args],
      {
        cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );

    const chunks = [];
    let bytes = 0;
    let exceeded = false;

    const timer = setTimeout(() => {
      child.kill("SIGKILL");
    }, 10000);

    child.stdout.on("data", (chunk) => {
      bytes += chunk.length;

      if (bytes > 65536) {
        exceeded = true;
        child.kill("SIGKILL");
        return;
      }

      chunks.push(chunk);
    });

    child.stderr.resume();
    child.stdin.on("error", () => {});

    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });

    child.once("close", (code) => {
      clearTimeout(timer);

      if (code !== 0 || exceeded)
        return reject(new Error("Checkpoint Git operation failed"));

      resolve(Buffer.concat(chunks).toString("utf8"));
    });

    child.stdin.end(payload);
  });
}

export async function restoreSessionCheckpoint({ cwd, baseSha, checkpoint }) {
  if (!/^[a-f0-9]{40}$/.test(baseSha ?? ""))
    throw new Error("Immutable base SHA required");

  if (!checkpoint || checkpoint.base_sha !== baseSha)
    throw new Error("Checkpoint base SHA mismatch");

  if (!Buffer.isBuffer(checkpoint.payload))
    throw new Error("Invalid checkpoint payload");

  if (checkpoint.payload.length > MAX_BYTES)
    throw new Error("Checkpoint size limit exceeded");

  const payload = Buffer.from(checkpoint.payload);

  const sha256 = createHash("sha256").update(payload).digest("hex");

  if (checkpoint.bytes !== payload.length || checkpoint.sha256 !== sha256)
    throw new Error("Checkpoint integrity mismatch");

  const validation = await validatePatch(payload);

  const temporary = await mkdtemp(join(tmpdir(), "orb-session-restore-"));

  const env = {
    PATH: "/usr/bin:/bin",
    HOME: temporary,
    LANG: "C",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    GIT_OPTIONAL_LOCKS: "0",
  };

  try {
    const head = await git(cwd, ["rev-parse", "--verify", "HEAD"], env);

    if (head.trim() !== baseSha) throw new Error("Workspace base SHA mismatch");

    const status = await git(
      cwd,
      ["status", "--porcelain=v1", "--untracked-files=no"],
      env,
    );

    if (status.trim()) throw new Error("Workspace contains tracked changes");

    if (!payload.length)
      return {
        restored: true,
        bytes: 0,
        changedFiles: 0,
        sha256,
      };

    await git(cwd, ["apply", "--check", "--binary", "-"], env, payload);

    await git(cwd, ["apply", "--binary", "-"], env, payload);

    return {
      restored: true,
      bytes: payload.length,
      changedFiles: validation.changedFiles,
      sha256,
    };
  } finally {
    await rm(temporary, {
      recursive: true,
      force: true,
    });
  }
}
