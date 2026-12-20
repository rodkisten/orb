function abortError(signal) {
  return signal?.reason instanceof Error
    ? signal.reason
    : new Error("Preparation wait canceled");
}

function waitForShared(entry, signal) {
  entry.waiters++;

  return new Promise((resolve, reject) => {
    let settled = false;

    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      entry.waiters--;
      callback(value);
    };

    const abort = () => {
      if (settled) return;

      if (entry.waiters === 1) {
        entry.controller.abort(abortError(signal));

        // Keep the final worker occupied until preparation settles.
        entry.promise.then(
          () => finish(reject, abortError(signal)),
          () => finish(reject, abortError(signal)),
        );
      } else {
        finish(reject, abortError(signal));
      }
    };

    signal?.addEventListener("abort", abort, { once: true });

    entry.promise.then(
      (value) => {
        if (signal?.aborted) {
          finish(reject, abortError(signal));
        } else {
          finish(resolve, value);
        }
      },
      (error) => finish(reject, signal?.aborted ? abortError(signal) : error),
    );

    if (signal?.aborted) abort();
  });
}

export function createPreparationCoordinator(
  prepare,
  { timeoutMs = 600000 } = {},
) {
  if (typeof prepare !== "function")
    throw new Error("Preparation function required");

  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1)
    throw new Error("Invalid preparation timeout");

  const pending = new Map();
  let stopping = false;

  return {
    run(input, signal) {
      if (stopping)
        return Promise.reject(new Error("Preparation coordinator stopped"));

      if (signal?.aborted) return Promise.reject(abortError(signal));

      const key = input.repository.toLowerCase() + "@" + input.sha;
      let entry = pending.get(key);

      if (entry?.controller.signal.aborted) {
        return Promise.reject(new Error("Previous preparation is stopping"));
      }

      if (!entry) {
        const controller = new AbortController();

        const timer = setTimeout(() => {
          controller.abort(
            new DOMException("Preparation deadline exceeded", "TimeoutError"),
          );
        }, timeoutMs);

        timer.unref?.();

        const promise = Promise.resolve()
          .then(() => {
            controller.signal.throwIfAborted();
            return prepare(input, controller.signal);
          })
          .then((value) => {
            controller.signal.throwIfAborted();
            return value;
          })
          .finally(() => {
            clearTimeout(timer);
            pending.delete(key);
          });

        promise.catch(() => {});

        entry = { controller, promise, waiters: 0 };
        pending.set(key, entry);
      }

      return waitForShared(entry, signal);
    },

    async stop() {
      stopping = true;

      const entries = [...pending.values()];

      for (const { controller } of entries) controller.abort();

      await Promise.allSettled(entries.map(({ promise }) => promise));
    },

    get pendingCount() {
      return pending.size;
    },
  };
}
