export function createSessionLifecycle({
  manager,
  registry,
  admission,
  confirmOrphanCleanup,
  maintain = () => {},
  intervalMs = 60000,
  onError = () => {},
}) {
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1000)
    throw new Error("Invalid session maintenance interval");

  let timer;
  let starting;
  let stopping = false;
  let shutdown;
  let maintenance;

  async function recover() {
    const interrupted = registry
      .list()
      .filter(
        (session) => session.state === "creating" || session.state === "busy",
      );

    if (interrupted.length) {
      const confirmed = await confirmOrphanCleanup(interrupted);

      if (confirmed !== true)
        throw new Error("Session orphan cleanup unconfirmed");

      registry.recoverInterrupted();
    }

    return {
      interrupted: interrupted.length,
      collection: manager.collect(),
    };
  }

  function tick() {
    if (stopping || maintenance) return maintenance;

    maintenance = Promise.resolve()
      .then(async () => {
        const state = admission.status();

        if (state.active || state.pending || manager.pendingOperations)
          return false;

        manager.collect();

        await maintain();

        return true;
      })
      .finally(() => {
        maintenance = undefined;
      });

    return maintenance;
  }

  function schedule() {
    if (stopping) return;

    timer = setTimeout(async () => {
      try {
        await tick();
      } catch (error) {
        onError(error);
      } finally {
        schedule();
      }
    }, intervalMs);

    timer.unref?.();
  }

  function start() {
    if (stopping) return Promise.reject(new Error("Session lifecycle stopped"));

    return (starting ??= (async () => {
      const result = await recover();

      schedule();

      return result;
    })());
  }

  function stop() {
    return (shutdown ??= (async () => {
      stopping = true;

      clearTimeout(timer);

      manager.stop();

      await Promise.allSettled([starting, maintenance]);

      await manager.shutdown();
    })());
  }

  return {
    start,
    stop,
    tick,
    get stopping() {
      return stopping;
    },
  };
}
