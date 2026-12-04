import { dockerEnvironment } from "./docker-env.mjs";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createExecutionPlan } from "./index.mjs";

export function containerArguments(plan, image, name) {
  if (!/^(?:[a-z0-9][a-z0-9./:_-]*@)?sha256:[a-f0-9]{64}$/.test(image))
    throw new Error("Digest-pinned image required");
  if (!/^orb-run-[a-f0-9-]+$/.test(name))
    throw new Error("Invalid container name");
  return [
    "run",
    "--rm",
    "--pull=never",
    "--name",
    name,
    "--network=none",
    "--read-only",
    "--user",
    plan.isolation.user,
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--memory",
    String(plan.limits.memoryBytes),
    "--memory-swap",
    String(plan.limits.memoryBytes),
    "--cpus",
    String(plan.limits.cpu),
    "--pids-limit",
    String(plan.limits.pids),
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,size=128m",
    "--tmpfs",
    // Task-local shims and compiled binaries must execute on this bounded tmpfs.
    "/scratch:rw,exec,nosuid,nodev,size=512m,uid=10001,gid=10001",
    "--workdir",
    "/scratch",
    "--env",
    "HOME=/scratch",
    ...(plan.limits.nodeHeapMiB
      ? [
          "--env",
          `NODE_OPTIONS=--max-old-space-size=${plan.limits.nodeHeapMiB}`,
        ]
      : []),
    "--env",
    "CARGO_HOME=/opt/cargo",
    "--env",
    "CARGO_TARGET_DIR=/scratch/target",
    "--env",
    "PYTHONDONTWRITEBYTECODE=1",
    "--env",
    "CI=1",
    "--env",
    "NO_COLOR=1",
    "--env",
    "PNPM_CONFIG_CACHE_DIR=/opt/pnpm-cache",
    // Dependencies are installed by the trusted builder, never by isolated jobs.
    "--env",
    "npm_config_verify_deps_before_run=false",
    "--env",
    "npm_config_offline=true",
    "--entrypoint",
    "/bin/sh",
    image,
    "-c",
    'echo \'[orb-runner] {"stage":"workspace_copy_start"}\' >&2; tar -C /workspace --exclude=\'./node_modules\' --exclude=\'./.venv\' -cf - . | tar -C /scratch -xf -; echo \'[orb-runner] {"stage":"workspace_copy_done"}\' >&2; if [ -d /workspace/node_modules ]; then mkdir -p /scratch/node_modules; for source in /workspace/node_modules/* /workspace/node_modules/.[!.]* /workspace/node_modules/..?*; do [ -e "$source" ] || [ -L "$source" ] || continue; name=${source##*/}; [ "$name" = ".pnpm-task-run-state-v1" ] && continue; ln -s "$source" "/scratch/node_modules/$name"; done; fi; if [ -d /workspace/.venv ]; then ln -s /workspace/.venv /scratch/.venv; fi; cd /scratch; export PATH="/scratch/node_modules/.bin:/workspace/node_modules/.bin:$PATH"; if [ -d .git ]; then git rev-parse --verify HEAD >/dev/null; echo \'[orb-runner] {"stage":"git_workspace_ready"}\' >&2; fi; echo \'[orb-runner] {"stage":"command_start"}\' >&2; exec "$@"',
    "orb-task",
    ...plan.argv,
  ];
}

export async function executePreparedImage(input, options) {
  const plan = createExecutionPlan(input, options.allowedRepositories);
  // Only trusted preparation code may resolve an image for this exact commit.
  const image = await options.resolvePreparedImage(plan.repository, plan.sha);
  const name = "orb-run-" + randomUUID();
  const args = containerArguments(plan, image, name);
  if (options.signal?.aborted) return { status: "canceled", output: "" };
  const env = dockerEnvironment(options);
  try {
    options.onOutput?.(
      "stderr",
      Buffer.from(
        "[orb-runner] " +
          JSON.stringify({ stage: "container_start", argv: plan.argv }) +
          "\n",
      ),
    );
  } catch {}
  const commandId = randomUUID();
  const started = performance.now();
  const emit = (type, detail = {}) =>
    options.onCommand?.({
      type,
      commandId,
      argv: plan.argv,
      cwd: "/scratch",
      ...detail,
    });
  emit("command.started");
  const child = spawn("/usr/bin/docker", args, {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const chunks = [];
  const formatterChunks = [];
  let formatterBytes = 0;
  let bytes = 0;
  let truncated = false;
  let stopReason;
  let cleanup;
  const remove = () => {
    if (!cleanup)
      cleanup = new Promise((resolve) => {
        const process = spawn("/usr/bin/docker", ["rm", "-f", name], {
          env,
          stdio: "ignore",
        });
        const timer = setTimeout(() => {
          process.kill("SIGKILL");
          resolve(false);
        }, 10000);
        process.once("error", () => {
          clearTimeout(timer);
          resolve(false);
        });
        process.once("close", (code) => {
          clearTimeout(timer);
          resolve(code === 0);
        });
      });
    return cleanup;
  };
  const stop = (reason) => {
    if (stopReason) return;
    stopReason = reason;
    void remove().finally(() => child.kill("SIGKILL"));
  };
  const capture = (stream, chunk) => {
    if (plan.task === "format-diff" && stream === "stdout") {
      formatterBytes += chunk.length;
      if (formatterBytes <= plan.limits.outputBytes)
        formatterChunks.push(chunk);
      else truncated = true;
      // Full file contents belong only in the authenticated result payload,
      // never in streamed logs or the ordinary stdout diagnostic buffer.
      return;
    }
    const remaining = plan.limits.outputBytes - bytes;
    if (chunk.length > remaining) truncated = true;
    if (remaining > 0) {
      const part = chunk.subarray(0, remaining);
      chunks.push(part);
      bytes += part.length;
      try {
        options.onOutput?.(stream, part, { type: "command.output", commandId });
      } catch {
        stop("failed");
      }
    }
  };
  child.stdout.on("data", (chunk) => capture("stdout", chunk));
  child.stderr.on("data", (chunk) => capture("stderr", chunk));
  const abort = () => stop("canceled");
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) abort();
  const timer = setTimeout(
    () => stop("timed_out"),
    plan.limits.timeoutSeconds * 1000,
  );
  try {
    const result = await new Promise((resolve) => {
      child.once("error", () => resolve({ code: null, error: true }));
      child.once("close", (code) => resolve({ code, error: false }));
    });
    const cleanupConfirmed =
      stopReason || result.error || result.code === 125 ? await remove() : true;
    const status =
      stopReason ?? (result.code === 0 && !truncated ? "succeeded" : "failed");
    emit("command.finished", {
      status,
      exitCode: result.code,
      durationMs: Math.round(performance.now() - started),
      truncated,
    });
    return {
      status,
      exitCode: result.code,
      output: Buffer.concat(chunks).toString("utf8"),
      truncated,
      ...(plan.task === "format-diff" && !truncated
        ? { formatPayload: Buffer.concat(formatterChunks).toString("utf8") }
        : {}),
      cleanupConfirmed,
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
  }
}
