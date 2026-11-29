function abortError(signal) {
  return signal?.reason instanceof Error
    ? signal.reason
    : new Error("Preparation wait canceled");
}

function waitForShared(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError(signal));
  return new Promise((resolve, reject) => {
    const abort = () => reject(abortError(signal));
    signal.addEventListener("abort", abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", abort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", abort);
        reject(error);
      },
    );
  });
}

export function createPreparationCoordinator(prepare) {
  if (typeof prepare !== "function")
    throw new Error("Preparation function required");

  const pending = new Map();
  let stopping = false;

  return {
    run(input, signal) {
      if (stopping)
        return Promise.reject(new Error("Preparation coordinator stopped"));
      const key = input.repository.toLowerCase() + "@" + input.sha;
      let entry = pending.get(key);
      if (!entry) {
        const controller = new AbortController();
        const promise = Promise.resolve()
          .then(() => prepare(input, controller.signal))
          .finally(() => pending.delete(key));
        promise.catch(() => {});
        entry = { controller, promise };
        pending.set(key, entry);
      }
      return waitForShared(entry.promise, signal);
    },
    stop() {
      stopping = true;
      for (const { controller } of pending.values()) controller.abort();
    },
    get pendingCount() {
      return pending.size;
    },
  };
}
