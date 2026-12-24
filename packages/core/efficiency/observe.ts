/**
 * Orb Efficiency Engine - Observe Module
 * Monitors performance and usage metrics
 */

/**
 * Metrics collected by the observe module
 */
export interface Metrics {
  requests: number;
  responses: number;
  cacheHits: number;
  cacheMisses: number;
  dedupHits: number;
  dedupMisses: number;
  trimSavings: number;
  executionTimeMs: number;
}

/**
 * Observation point in the system
 */
export interface ObservationPoint {
  name: string;
  timestamp: number;
  tags: Record<string, string>;
  value?: number;
  duration?: number;
}

/**
 * Observer for collecting metrics
 */
export class Observer {
  /** Upper bound on distinct `other()` keys held in memory. */
  static readonly MAX_CUSTOM_KEYS = 256;

  private metrics: Metrics = {
    requests: 0,
    responses: 0,
    cacheHits: 0,
    cacheMisses: 0,
    dedupHits: 0,
    dedupMisses: 0,
    trimSavings: 0,
    executionTimeMs: 0,
  };

  private counters: Map<string, number> = new Map();
  private overflows = 0;
  private observations: ObservationPoint[] = [];

  /**
   * Record a request
   */
  request(): void {
    this.metrics.requests++;
  }

  /**
   * Record a response
   */
  response(): void {
    this.metrics.responses++;
  }

  /**
   * Record a cache hit
   */
  cacheHit(): void {
    this.metrics.cacheHits++;
  }

  /**
   * Record a cache miss
   */
  cacheMiss(): void {
    this.metrics.cacheMisses++;
  }

  /**
   * Record a dedup hit
   */
  dedupHit(): void {
    this.metrics.dedupHits++;
  }

  /**
   * Record a dedup miss
   */
  dedupMiss(): void {
    this.metrics.dedupMisses++;
  }

  /**
   * Record trim savings
   */
  trimSavings(tokens: number): void {
    this.metrics.trimSavings += tokens;
  }

  /**
   * Record execution time
   */
  executionTime(ms: number): void {
    this.metrics.executionTimeMs += ms;
  }

  /**
   * Record a named counter that has no dedicated field. Bounded by
   * `MAX_CUSTOM_KEYS` distinct names so a caller cannot grow memory without
   * limit; later names for a known key keep counting.
   */
  other(name: string, tag?: string): void {
    const key = tag ? name + ':' + tag : name;
    const current = this.counters.get(key) ?? 0;
    if (current === 0 && this.counters.size >= Observer.MAX_CUSTOM_KEYS) {
      this.overflows++;
      return;
    }
    this.counters.set(key, current + 1);
  }

  /**
   * Cumulative value of a named counter recorded with `other()`.
   */
  custom(name: string, tag?: string): number {
    return this.counters.get(tag ? name + ':' + tag : name) ?? 0;
  }

  /**
   * Observe a point in time
   */
  observe(
    name: string,
    tags: Record<string, string> = {},
    value?: number,
    duration?: number,
  ): void {
    this.observations.push({
      name,
      timestamp: Date.now(),
      tags,
      value,
      duration,
    });
  }

  /**
   * Get current metrics
   */
  getMetrics(): Metrics {
    return { ...this.metrics };
  }

  /**
   * Get observations
   */
  getObservations(): ObservationPoint[] {
    return [...this.observations];
  }

  /**
   * Reset metrics
   */
  reset(): void {
    this.metrics = {
      requests: 0,
      responses: 0,
      cacheHits: 0,
      cacheMisses: 0,
      dedupHits: 0,
      dedupMisses: 0,
      trimSavings: 0,
      executionTimeMs: 0,
    };
    this.counters.clear();
    this.overflows = 0;
    this.observations = [];
  }

  /**
   * Report summary
   */
  report(): string {
    const {
      requests,
      responses,
      cacheHits,
      cacheMisses,
      dedupHits,
      dedupMisses,
      trimSavings,
      executionTimeMs,
    } = this.metrics;

    const cacheHitRate =
      cacheHits + cacheMisses > 0
        ? ((cacheHits / (cacheHits + cacheMisses)) * 100).toFixed(1)
        : '0.0';

    return `Orb Efficiency Report:
  Requests: ${requests}
  Responses: ${responses}
  Cache Hit Rate: ${cacheHitRate}%
  Cache Hits: ${cacheHits}, Misses: ${cacheMisses}
  Dedup Hits: ${dedupHits}, Misses: ${dedupMisses}
  Trim Savings: ${trimSavings} tokens
  Total Execution Time: ${executionTimeMs.toFixed(2)}ms
`;
  }
}

/**
 * Global observer instance
 */
export const observer = new Observer();
