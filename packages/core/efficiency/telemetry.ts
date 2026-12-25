/**
 * Orb Efficiency Engine - Telemetry
 * Collects and reports efficiency metrics
 */

import { LRUCache } from './cache.ts';

/**
 * Metric types
 */
export type MetricType = 'count' | 'timer' | 'gauge' | 'histogram';

/**
 * Metric point
 */
export interface MetricPoint {
  name: string;
  type: MetricType;
  value: number;
  timestamp: number;
  tags?: Record<string, string>;
}

/**
 * Sink that receives flushed metric batches. Returning a promise lets the
 * flush await delivery so a failure is observable by the caller.
 */
export type TelemetrySink = (points: MetricPoint[]) => void | Promise<void>;

/**
 * Telemetry configuration
 */
export interface TelemetryConfig {
  enabled: boolean;
  flushIntervalMs: number;
  maxPoints: number;
  endpoint?: string;
  sink?: TelemetrySink;
}

/**
 * Telemetry reporter
 */
export class Telemetry {
  private config: TelemetryConfig;
  private points: MetricPoint[] = [];
  private timers: Map<string, number> = new Map();
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private dropped = 0;

  constructor(config: Partial<TelemetryConfig> = {}) {
    this.config = {
      enabled: true,
      flushIntervalMs: 5000,
      maxPoints: 10000,
      ...config,
    };
  }

  /**
   * Record a counter metric
   */
  counter(name: string, value: number = 1, tags?: Record<string, string>): void {
    if (!this.config.enabled) return;
    this.points.push({
      name,
      type: 'count',
      value,
      timestamp: Date.now(),
      tags,
    });
    this.checkFlush();
  }

  /**
   * Start timing a operation
   */
  startTimer(name: string): void {
    if (!this.config.enabled) return;
    this.timers.set(name, Date.now());
  }

  /**
   * Stop timing and record a timer metric
   */
  stopTimer(name: string, tags?: Record<string, string>): void {
    if (!this.config.enabled) return;
    const start = this.timers.get(name);
    if (!start) return;

    const duration = Date.now() - start;
    this.points.push({
      name,
      type: 'timer',
      value: duration,
      timestamp: Date.now(),
      tags,
    });
    this.timers.delete(name);
    this.checkFlush();
  }

  /**
   * Record a gauge metric
   */
  gauge(name: string, value: number, tags?: Record<string, string>): void {
    if (!this.config.enabled) return;
    this.points.push({
      name,
      type: 'gauge',
      value,
      timestamp: Date.now(),
      tags,
    });
    this.checkFlush();
  }

  /**
   * Record a histogram metric (for distributions)
   */
  histogram(name: string, value: number, tags?: Record<string, string>): void {
    if (!this.config.enabled) return;
    this.points.push({
      name,
      type: 'histogram',
      value,
      timestamp: Date.now(),
      tags,
    });
    this.checkFlush();
  }

  /**
   * Record a custom metric
   */
  record(metric: MetricPoint): void {
    if (!this.config.enabled) return;
    this.points.push(metric);
    this.checkFlush();
  }

  /**
   * Check if we should flush
   */
  private checkFlush(): void {
    if (this.points.length >= this.config.maxPoints) {
      this.flush();
    }
  }

  /**
   * Flush metrics to the configured sink.
   *
   * Without a sink the batch is discarded: silently shipping metrics to an
   * undeclared destination is worse than losing them. Errors from a sink are
   * swallowed here so a metrics failure never breaks the caller; check
   * `stats().dropped` to detect loss.
   */
  flush(): void {
    if (this.points.length === 0) return;

    const batch = [...this.points];
    this.points = [];

    const sink = this.config.sink;
    if (!sink) {
      this.dropped += batch.length;
      return;
    }
    try {
      const result = sink(batch);
      if (result && typeof (result as Promise<void>).catch === 'function') {
        (result as Promise<void>).catch(() => {
          this.dropped += batch.length;
        });
      }
    } catch {
      this.dropped += batch.length;
    }
  }

  /**
   * Start periodic flush
   */
  start(): void {
    if (this.flushTimer) return;
    this.flushTimer = setInterval(() => this.flush(), this.config.flushIntervalMs);
  }

  /**
   * Stop periodic flush
   */
  stop(): void {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    this.flush();
  }

  /**
   * Get stats
   */
  stats(): { pending: number; timers: number; dropped: number } {
    return {
      pending: this.points.length,
      timers: this.timers.size,
      dropped: this.dropped,
    };
  }
}

/**
 * Create telemetry instance
 */
export function createTelemetry(config?: Partial<TelemetryConfig>): Telemetry {
  return new Telemetry(config);
}
