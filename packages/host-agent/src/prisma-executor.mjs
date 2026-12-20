import { spawn } from "node:child_process";
import { join } from "node:path";

const MAX_OUTPUT = 512 * 1024;

export async function executePrismaBatch(input, { env, path, signal }) {
  const startedAt = Date.now();

  if (signal?.aborted) {
    return {
      status: "canceled",
      reason: "canceled_before_start",
    };
  }

  const executable = join(
    env.HOME,
    ".local/state/prisma-selkies/automation/run-batch.sh",
  );

  return new Promise((resolve) => {
    const child = spawn(executable, [], {
      detached: true,
      env: {
        HOME: env.HOME,
        PATH: path,
        LANG: "C.UTF-8",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const chunks = [];
    let size = 0;
    let settled = false;
    let canceled = false;
    let overflow = false;
    let killTimer;

    const terminate = () => {
      if (!child.pid) return;

      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {}

      killTimer ??= setTimeout(() => {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {}
      }, 8000);

      killTimer.unref();
    };

    const abort = () => {
      canceled = true;
      terminate();
    };

    const finish = (value) => {
      if (settled) return;
      settled = true;

      clearTimeout(killTimer);
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);

      resolve({
        ...value,
        durationMs: Date.now() - startedAt,
      });
    };

    const timeout = setTimeout(terminate, 135000);

    timeout.unref();

    child.stdout.on("data", (chunk) => {
      size += chunk.length;

      if (size > MAX_OUTPUT) {
        overflow = true;
        terminate();
        return;
      }

      chunks.push(chunk);
    });

    // Do not persist arbitrary browser stderr.
    child.stderr.resume();

    child.stdin.on("error", () => {});

    child.once("error", () => {
      finish({
        status: "failed",
        reason: "executor_unavailable",
      });
    });

    child.once("close", (code) => {
      if (canceled) {
        return finish({
          status: "canceled",
          reason: "canceled",
        });
      }

      if (overflow) {
        return finish({
          status: "failed",
          reason: "output_limit",
        });
      }

      let result;

      try {
        result = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return finish({
          status: "failed",
          reason: "invalid_executor_response",
        });
      }

      finish({
        status: code === 0 && result.ok === true ? "succeeded" : "failed",
        result,
      });
    });

    signal?.addEventListener("abort", abort, { once: true });

    if (signal?.aborted) abort();

    child.stdin.end(JSON.stringify(input));
  });
}
