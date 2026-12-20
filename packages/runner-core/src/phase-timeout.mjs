// Phase-scoped timeouts with cooperative cancellation.
//
// Each execution phase (queue wait, admission, image preparation, execution,
// cleanup...) gets an independent deadline. Unlike Promise.race, aborting a
// phase propagates through an AbortSignal so the underlying I/O actually
// stops instead of continuing to run unattended.

export const DEFAULT_PHASE_TIMEOUTS = Object.freeze({
  admission: 60000,
  preparation: 600000,
  execution: 600000,
  cleanup: 15000,
});

export function normalizePhaseTimeouts(overrides = {}) {
  const timeouts = { ...DEFAULT_PHASE_TIMEOUTS, ...overrides };

  for (const [phase, ms] of Object.entries(timeouts)) {
    if (!Number.isSafeInteger(ms) || ms <= 0 || ms > 3600000)
      throw new Error(`Invalid timeout for phase: ${phase}`);
  }

  return timeouts;
}

// A phase timeout never replaces real cancellation. When the parent signal is
// aborted the phase aborts with the parent reason; when the deadline elapses
// the phase aborts with a `phase_timeout` error that names the phase.
export function createPhaseScope(parentSignal, phase, timeoutMs) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0)
    throw new Error("Invalid phase timeout");

  const controller = new AbortController();

  let timedOut = false;

  const onParentAbort = () => controller.abort(parentSignal.reason);

  if (parentSignal?.aborted) {
    controller.abort(parentSignal.reason);
  } else {
    parentSignal?.addEventListener("abort", onParentAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(
      Object.assign(new Error(`Phase timed out: ${phase}`), {
        code: "PHASE_TIMEOUT",
        phase,
        timeoutMs,
      }),
    );
  }, timeoutMs);

  timer.unref?.();

  return {
    signal: controller.signal,
    phase,
    get timedOut() {
      return timedOut;
    },
    // Run work under the phase deadline. The work must honour the signal.
    async run(task) {
      try {
        controller.signal.throwIfAborted();

        return await task(controller.signal);
      } finally {
        // Re-throw phase timeouts as a typed reason callers can classify.
        if (timedOut && controller.signal.aborted)
          throw controller.signal.reason;
      }
    },
    dispose() {
      clearTimeout(timer);
      parentSignal?.removeEventListener("abort", onParentAbort);
    },
  };
}
