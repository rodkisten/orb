import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { generatePatch } from "./patch-generator.mjs";
import { restoreSessionCheckpoint } from "./session-restore.mjs";

export const MAX_SESSION_PATCH_BYTES = 8 * 1024 * 1024;

export async function readSessionInput(
  stream,
  maxBytes = MAX_SESSION_PATCH_BYTES,
) {
  if (
    !Number.isSafeInteger(maxBytes) ||
    maxBytes < 1 ||
    maxBytes > MAX_SESSION_PATCH_BYTES
  )
    throw new Error("Invalid session input limit");

  const chunks = [];
  let bytes = 0;

  for await (const value of stream) {
    const chunk = Buffer.from(value);

    bytes += chunk.length;

    if (bytes > maxBytes) throw new Error("Session input limit exceeded");

    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

export async function runSessionCommand({
  cwd,
  baseSha,
  checkpoint,
  checkpointSha256,
  argv,
  env = process.env,
  execute,
  restore = restoreSessionCheckpoint,
  generate = generatePatch,
}) {
  if (!/^[a-f0-9]{40}$/.test(baseSha ?? ""))
    throw new Error("Immutable base SHA required");

  if (
    !Array.isArray(argv) ||
    argv.length < 1 ||
    argv.length > 64 ||
    argv.some((arg) => typeof arg !== "string" || arg.includes("\0")) ||
    !argv[0] ||
    argv[0].startsWith("-")
  )
    throw new Error("Invalid session command");

  if (
    !Buffer.isBuffer(checkpoint) ||
    checkpoint.length > MAX_SESSION_PATCH_BYTES
  )
    throw new Error("Invalid session checkpoint");

  const payload = Buffer.from(checkpoint);

  const digest = createHash("sha256").update(payload).digest("hex");

  if (digest !== checkpointSha256)
    throw new Error("Checkpoint integrity mismatch");

  await restore({
    cwd,
    baseSha,
    checkpoint: {
      base_sha: baseSha,
      bytes: payload.length,
      sha256: digest,
      payload,
    },
  });

  const exitCode = await (execute ?? executeCommand)({
    cwd,
    argv,
    env,
  });

  if (!Number.isInteger(exitCode) || exitCode < 0)
    throw new Error("Invalid command exit code");

  if (exitCode !== 0)
    return {
      exitCode,
      checkpoint: null,
    };

  const next = await generate({
    cwd,
    baseSha,
  });

  if (!Buffer.isBuffer(next) || next.length > MAX_SESSION_PATCH_BYTES)
    throw new Error("Invalid generated checkpoint");

  return {
    exitCode: 0,
    checkpoint: next,
    bytes: next.length,
    sha256: createHash("sha256").update(next).digest("hex"),
  };
}

function executeCommand({ cwd, argv, env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd,
      env,
      stdio: ["ignore", 2, 2],
    });

    child.once("error", reject);
    child.once("close", (code) => resolve(code ?? 1));
  });
}
