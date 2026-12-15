export function createExecutionAdmission({
  capacity = 2,
  maxPending = 16,
} = {}) {
  if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 4)
    throw new Error("Invalid execution capacity");

  if (!Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > 128)
    throw new Error("Invalid pending capacity");

  let active = 0;
  let stopping = false;

  const pending = [];
  const idleWaiters = [];

  function notifyIdle() {
    if (active || pending.length) return;

    for (const resolve of idleWaiters.splice(0)) resolve();
  }

  function lease() {
    active++;

    let released = false;

    return () => {
      if (released) return false;

      released = true;
      active--;

      dispatch();
      notifyIdle();

      return true;
    };
  }

  function dispatch() {
    while (!stopping && active < capacity && pending.length) {
      const waiter = pending.shift();

      waiter.signal?.removeEventListener("abort", waiter.abort);

      if (waiter.signal?.aborted) {
        waiter.reject(waiter.signal.reason);
        continue;
      }

      waiter.resolve(lease());
    }
  }

  function tryAcquire() {
    if (stopping || active >= capacity || pending.length) return null;

    return lease();
  }

  function acquire({ signal } = {}) {
    if (stopping)
      return Promise.reject(new Error("Execution admission stopped"));

    if (signal?.aborted) return Promise.reject(signal.reason);

    const immediate = tryAcquire();

    if (immediate) return Promise.resolve(immediate);

    if (pending.length >= maxPending)
      return Promise.reject(new Error("Execution admission queue full"));

    return new Promise((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        signal,
        abort: null,
      };

      waiter.abort = () => {
        const index = pending.indexOf(waiter);

        if (index < 0) return;

        pending.splice(index, 1);

        signal?.removeEventListener("abort", waiter.abort);

        reject(signal.reason);

        notifyIdle();
      };

      pending.push(waiter);

      signal?.addEventListener("abort", waiter.abort, { once: true });

      if (signal?.aborted) waiter.abort();
    });
  }

  async function tryRun(task) {
    const release = tryAcquire();

    if (!release) return false;

    try {
      return await task();
    } finally {
      release();
    }
  }

  async function run(task, options) {
    const release = await acquire(options);

    try {
      options?.signal?.throwIfAborted();

      return await task();
    } finally {
      release();
    }
  }

  function stop() {
    stopping = true;

    for (const waiter of pending.splice(0)) {
      waiter.signal?.removeEventListener("abort", waiter.abort);

      waiter.reject(new Error("Execution admission stopped"));
    }

    notifyIdle();
  }

  function idle() {
    if (!active && !pending.length) return Promise.resolve();

    return new Promise((resolve) => idleWaiters.push(resolve));
  }

  function status() {
    return {
      capacity,
      active,
      pending: pending.length,
      available: capacity - active,
      stopping,
    };
  }

  return {
    acquire,
    tryAcquire,
    run,
    tryRun,
    stop,
    idle,
    status,
  };
}
