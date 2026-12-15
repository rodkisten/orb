export function createWorkerPool({
  workers,
  storage,
  admission,
  intervalMs = 250,
  onError = () => {},
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  if (!Array.isArray(workers) || workers.length === 0)
    throw new Error("Worker pool requires at least one worker");
  if (!Number.isInteger(intervalMs) || intervalMs < 1)
    throw new Error("Invalid worker pool interval");

  let started = false;
  let stopping = false;
  const timers = Array.from({ length: workers.length });
  const active = new Set();

  const runSlot = (index) => {
    if (stopping) return;
    let task;
    task = Promise.resolve()

      .then(() => {
        const tick = () =>
          storage
            ? storage.run(() => workers[index].tick())
            : workers[index].tick();

        return admission ? admission.tryRun(tick) : tick();
      })
      .catch((error) => onError(error, index))
      .finally(() => {
        active.delete(task);
        if (!stopping)
          timers[index] = setTimer(() => runSlot(index), intervalMs);
      });
    active.add(task);
  };

  return {
    start() {
      if (started || stopping) return false;
      started = true;
      for (let index = 0; index < workers.length; index++) runSlot(index);
      return true;
    },
    cancel(id) {
      for (const worker of workers) {
        if (worker.cancel(id)) return true;
      }
      return false;
    },
    async stop() {
      if (stopping) {
        await Promise.allSettled(active);
        return;
      }
      stopping = true;
      for (const timer of timers) if (timer) clearTimer(timer);
      for (const worker of workers) worker.stop();
      await Promise.allSettled(active);
      await storage?.stop();
    },
    get size() {
      return workers.length;
    },
    get activeIds() {
      return workers.map((worker) => worker.activeId).filter(Boolean);
    },
  };
}
