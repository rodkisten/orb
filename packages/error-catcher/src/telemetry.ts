export interface Span {
  name: string;
  durationMs: number;
  status: 'ok' | 'error';
}

export interface TelemetryOptions {
  sampleRate?: number;
  maxQueueSize?: number;
  exportSpans: (spans: readonly Span[]) => void | Promise<void>;
  captureError?: (error: unknown) => void;
}

export function createTelemetry(options: TelemetryOptions) {
  const rate = options.sampleRate ?? 0.05;
  const limit = options.maxQueueSize ?? 1000;
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) throw new RangeError('Invalid sample rate');
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError('Invalid queue size');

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
    if (queue.length >= limit) {
      dropped++;
      return;
    }
    queue.push(span);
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

  async function flush() {
    if (flushing || queue.length === 0) return;
    flushing = true;
    const batch = queue.splice(0);
    try {
      await options.exportSpans(batch);
    } catch {
      failures++;
      dropped += batch.length;
    } finally {
      flushing = false;
    }
  }

  return {
    traced,
    startSpan,
    captureException,
    flush,
    stats: () => ({ queued: queue.length, dropped, failures }),
  };
}
