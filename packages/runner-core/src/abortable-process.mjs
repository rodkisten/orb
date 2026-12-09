import { spawn } from "node:child_process";

function createTermination(child, graceMs) {
  let timer;
  let reason;

  return {
    stop(error) {
      if (reason) return;

      reason = error;
      child.kill("SIGTERM");

      timer = setTimeout(() => {
        child.kill("SIGKILL");
      }, graceMs);

      timer.unref();
    },
    dispose() {
      clearTimeout(timer);
    },
    get reason() {
      return reason;
    },
  };
}

function captureOutput(child, termination, maxBuffer) {
  const chunks = [];

  let bytes = 0;

  child.stdout.resume();

  child.stderr.on("data", (chunk) => {
    const remaining = maxBuffer - bytes;

    if (remaining > 0) {
      const part = chunk.subarray(0, remaining);

      chunks.push(part);
      bytes += part.length;
    }

    if (chunk.length > remaining) {
      termination.stop(new Error("Process output limit exceeded"));
    }
  });

  return () => Buffer.concat(chunks).toString("utf8");
}

function waitForClose(child) {
  return new Promise((resolve) => {
    let error;

    child.once("error", (failure) => {
      error = failure;
    });

    child.once("close", (code, signal) => {
      resolve({ code, signal, error });
    });
  });
}

function validateProcessResult(result, termination, stderr) {
  const failure = termination.reason ?? result.error;

  if (failure || result.code !== 0) {
    throw Object.assign(new Error(failure?.message ?? "Process failed"), {
      name: failure?.name ?? "Error",
      code: result.code,
      signal: result.signal,
      killed: Boolean(termination.reason),
      stderr: stderr(),
    });
  }
}

// Never settle on cancellation alone: wait for the local child to close.
export async function runAbortableProcess(
  executable,
  args,
  {
    env,
    signal,
    timeout = 600000,
    graceMs = 5000,
    maxBuffer = 4 * 1024 * 1024,
  } = {},
) {
  signal?.throwIfAborted();

  const child = spawn(executable, args, {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const termination = createTermination(child, graceMs);
  const stderr = captureOutput(child, termination, maxBuffer);
  const closed = waitForClose(child);
  const abort = () =>
    termination.stop(
      signal.reason instanceof Error
        ? signal.reason
        : new DOMException("Process canceled", "AbortError"),
    );
  const timer = setTimeout(() => {
    termination.stop(
      new DOMException("Process deadline exceeded", "TimeoutError"),
    );
  }, timeout);

  signal?.addEventListener("abort", abort, { once: true });

  if (signal?.aborted) abort();

  try {
    const result = await closed;

    validateProcessResult(result, termination, stderr);
  } finally {
    clearTimeout(timer);
    termination.dispose();
    signal?.removeEventListener("abort", abort);
  }
}
