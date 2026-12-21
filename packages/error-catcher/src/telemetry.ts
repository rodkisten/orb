export interface Span {
  name: string;
  durationMs: number;
  status: 'ok' | 'error';
}

export interface TelemetryOptions {
  sampleRate?: number;
  maxQueueSize?: number;
  maxBatchSize?: number;
  flushIntervalMs?: number;
  exportSpans: (spans: readonly Span[]) => void | Promise<void>;
  captureError?: (error: unknown) => void;
}

export function createTelemetry(options: TelemetryOptions) {
  const rate = options.sampleRate ?? 0.05;
  const limit = options.maxQueueSize ?? 1000;
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) throw new RangeError('Invalid sample rate');
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Invalid queue size');

  const batchSize = options.maxBatchSize ?? 100;
  const interval = options.flushIntervalMs ?? 0;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) throw new RangeError('Invalid batch size');
  if (!Number.isSafeInteger(interval) || interval < 0)
    throw new RangeError('Invalid flush interval');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const queue: Span[] = [];
  let dropped = 0;
  let failures = 0;
  let flushing = false;

  function captureException(error: unknown) {
    try {
      options.captureError?.(error);
    } catch {
      failures++;
    }
  }

  function record(span: Span) {
    if (stopped || queue.length >= limit) {
      dropped++;
      return;
    }
    queue.push(span);
    schedule();
  }

  function startSpan<T>(name: string, run: () => T): T {
    const sampled = rate === 1 || (rate > 0 && Math.random() < rate);
    const start = sampled ? performance.now() : 0;
    const finish = (status: Span['status']) => {
      if (sampled) record({ name, status, durationMs: performance.now() - start });
    };
    try {
      const result = run();
      if (result instanceof Promise) {
        void result.then(
          () => finish('ok'),
          (error: unknown) => {
            finish('error');
            captureException(error);
          },
        );
      } else {
        finish('ok');
      }
      return result;
    } catch (error) {
      finish('error');
      captureException(error);
      throw error;
    }
  }

  function traced<This, Args extends unknown[], Result>(
    name: string,
    fn: (this: This, ...args: Args) => Result,
  ) {
    return function (this: This, ...args: Args): Result {
      return startSpan(name, () => fn.apply(this, args));
    };
  }

  function schedule() {
    if (stopped || !interval || timer !== undefined || flushing || !queue.length) return;
    timer = setTimeout(
      () => {
        timer = undefined;
        void flush();
      },
      queue.length >= batchSize ? 0 : interval,
    );
  }

  async function flush() {
    if (flushing || queue.length === 0) return;
    flushing = true;
    const batch = queue.splice(0, batchSize);
    try {
      await options.exportSpans(batch);
    } catch {
      failures++;
      dropped += batch.length;
    } finally {
      flushing = false;
      schedule();
    }
  }

  return {
    traced,
    startSpan,
    captureException,
    flush,
    stop() {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
    stats: () => ({ queued: queue.length, dropped, failures }),
  };
}
