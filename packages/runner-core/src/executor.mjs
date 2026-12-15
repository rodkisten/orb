import { dockerEnvironment } from "./docker-env.mjs";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createExecutionPlan } from "./index.mjs";
import { workspaceBootstrap } from "./workspace-bootstrap.mjs";
import { createPatchCapture } from "./patch-capture.mjs";
import {
  createSessionTransport,
  createSessionCapture,
  sessionRuntimeArguments,
} from "./session-transport.mjs";

export function containerArguments(plan, image, name, session) {
  if (session && plan.task !== "dev-exec-patch")
    throw new Error("Invalid session execution plan");
  if (!/^(?:[a-z0-9][a-z0-9./:_-]*@)?sha256:[a-f0-9]{64}$/.test(image))
    throw new Error("Digest-pinned image required");
  if (!/^orb-run-[a-f0-9-]+$/.test(name))
    throw new Error("Invalid container name");
  return [
    "run",
    "--rm",
    ...(session ? ["--interactive"] : []),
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
    "--env",
    "PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false",
    "--env",
    "PNPM_CONFIG_OFFLINE=true",
    "--entrypoint",
    "/bin/sh",
    image,
    "-c",
    workspaceBootstrap,
    "orb-task",
    ...(session
      ? sessionRuntimeArguments(plan, session)
      : plan.task === "dev-exec-patch"
        ? ["node", "/opt/orb-tools/dev-exec-patch.mjs", plan.sha, ...plan.argv]
        : plan.argv),
  ];
}

function createContainerRemoval(name, env) {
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
  return remove;
}

function createOutputCapture(plan, options, commandId, stop) {
  const chunks = [];
  const formatterChunks = [];
  let formatterBytes = 0;
  let bytes = 0;
  let truncated = false;
  const capture = (stream, chunk) => {
    if (
      ["format-diff", "format-diff-oxfmt", "format-diff-prettier"].includes(
        plan.task,
      ) &&
      stream === "stdout"
    ) {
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
  return {
    capture,
    chunks,
    formatterChunks,
    get truncated() {
      return truncated;
    },
  };
}

export async function executePreparedImage(input, options) {
  const plan = createExecutionPlan(input, options.allowedRepositories);
  const session =
    options.sessionCheckpoint === undefined
      ? null
      : createSessionTransport(options.sessionCheckpoint);

  if (session && plan.task !== "dev-exec-patch")
    throw new Error("Invalid session execution plan");

  const exportsPatch = plan.task === "dev-exec-patch" && !session;

  if (exportsPatch && (!options.artifactRoot || !options.jobId))
    throw new Error("Patch artifact destination required");
  // Only trusted preparation code may resolve an image for this exact commit.
  const image = await options.resolvePreparedImage(plan.repository, plan.sha);
  const name = "orb-run-" + randomUUID();
  const args = containerArguments(plan, image, name, session);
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
    stdio: [session ? "pipe" : "ignore", "pipe", "pipe"],
  });
  let stopReason;
  const remove = createContainerRemoval(name, env);
  const stop = (reason) => {
    if (stopReason) return;
    stopReason = reason;
    void remove().finally(() => child.kill("SIGKILL"));
  };
  const output = createOutputCapture(plan, options, commandId, stop);
  const patch = exportsPatch
    ? createPatchCapture({ onOverflow: () => stop("failed") })
    : null;

  const sessionCapture = session
    ? createSessionCapture({
        onOverflow: () => stop("failed"),
      })
    : null;

  child.stdout.on("data", (chunk) => {
    if (sessionCapture) sessionCapture.append(chunk);
    else if (patch) patch.append(chunk);
    else output.capture("stdout", chunk);
  });
  child.stderr.on("data", (chunk) => output.capture("stderr", chunk));
  const abort = () => stop("canceled");
  options.signal?.addEventListener("abort", abort, { once: true });
  if (options.signal?.aborted) abort();
  const timer = setTimeout(
    () => stop("timed_out"),
    plan.limits.timeoutSeconds * 1000,
  );
  try {
    const completion = new Promise((resolve) => {
      child.once("error", () => resolve({ code: null, error: true }));
      child.once("close", (code) => resolve({ code, error: false }));
    });

    if (session) {
      child.stdin.on("error", () => stop("failed"));
      child.stdin.end(session.payload);
    }

    const result = await completion;
    const cleanupConfirmed =
      stopReason || result.error || result.code === 125 ? await remove() : true;
    const { truncated, chunks, formatterChunks } = output;
    let status =
      stopReason ??
      (result.code === 0 &&
      !truncated &&
      !patch?.overflow &&
      !sessionCapture?.overflow &&
      (!session || cleanupConfirmed)
        ? "succeeded"
        : "failed");

    let artifact;
    let reason;
    let sessionCheckpoint;

    if (sessionCapture && status === "succeeded") {
      try {
        options.signal?.throwIfAborted();
        sessionCheckpoint = await sessionCapture.finalize();
        options.signal?.throwIfAborted();
      } catch {
        status = options.signal?.aborted ? "canceled" : "failed";
        reason = "session_checkpoint_validation_failed";
        sessionCheckpoint = undefined;
      }
    }

    if (sessionCapture?.overflow) reason = "session_checkpoint_limit_exceeded";

    if (patch && status === "succeeded") {
      try {
        options.signal?.throwIfAborted();

        artifact = await patch.publish({
          root: options.artifactRoot,
          jobId: options.jobId,
          repository: plan.repository,
          baseSha: plan.sha,
        });

        options.signal?.throwIfAborted();
      } catch {
        status = options.signal?.aborted ? "canceled" : "failed";
        reason = "patch_artifact_publication_failed";
        artifact = undefined;
      }
    }

    if (patch?.overflow) reason = "patch_artifact_limit_exceeded";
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
      ...(["format-diff", "format-diff-oxfmt", "format-diff-prettier"].includes(
        plan.task,
      ) && !truncated
        ? { formatPayload: Buffer.concat(formatterChunks).toString("utf8") }
        : {}),
      cleanupConfirmed,
      ...(artifact ? { artifact } : {}),
      ...(sessionCheckpoint ? { sessionCheckpoint } : {}),
      ...(reason ? { reason } : {}),
    };
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", abort);
  }
}
