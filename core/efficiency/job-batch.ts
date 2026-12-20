/**
 * Orb Efficiency Engine - Job Batching
 * Batches multiple jobs to reduce overhead
 */

/**
 * Job request type
 */
export interface JobRequest {
  id: string;
  type: string;
  payload: unknown;
  priority: number;
  timestamp: number;
}

/**
 * Batch result type
 */
export interface BatchResult {
  jobId: string;
  success: boolean;
  result?: unknown;
  error?: string;
}

/**
 * Internal queued job carrying its promise resolvers
 */
interface QueuedJob extends JobRequest {
  resolve: (result: BatchResult) => void;
  reject: (error: Error) => void;
}

/**
 * Job batch handler
 */
export class JobBatcher {
  private queue: QueuedJob[] = [];
  private maxSize: number = 10;
  private timeoutMs: number = 100;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(maxSize: number = 10, timeoutMs: number = 100) {
    this.maxSize = maxSize;
    this.timeoutMs = timeoutMs;
  }

  /**
   * Add job to batch queue
   */
  add(job: JobRequest): Promise<BatchResult> {
    return new Promise((resolve, reject) => {
      const queued: QueuedJob = {
        ...job,
        timestamp: Date.now(),
        resolve,
        reject,
      };

      this.queue.push(queued);

      // Sort by priority (higher first)
      this.queue.sort((a, b) => b.priority - a.priority);

      // Flush if queue is full
      if (this.queue.length >= this.maxSize) {
        this.flush();
      } else if (!this.timer) {
        this.timer = setTimeout(() => this.flush(), this.timeoutMs);
      }
    });
  }

  /**
   * Flush queue into batches
   */
  flush(): void {
    if (this.queue.length === 0) return;

    const batch = [...this.queue];
    this.queue = [];
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    // Group by job type for efficiency
    const batches = this.groupByType(batch);

    // Process each batch
    for (const [type, jobs] of batches.entries()) {
      this.processBatch(type, jobs);
    }
  }

  /**
   * Group jobs by type
   */
  private groupByType(jobs: QueuedJob[]): Map<string, QueuedJob[]> {
    const grouped = new Map<string, QueuedJob[]>();
    for (const job of jobs) {
      const existing = grouped.get(job.type) || [];
      existing.push(job);
      grouped.set(job.type, existing);
    }
    return grouped;
  }

  /**
   * Process a batch of same-type jobs
   */
  private processBatch(_type: string, jobs: QueuedJob[]): void {
    // Placeholder for actual batch processing
    // In real implementation, this would dispatch to specialized batch handlers
    for (const job of jobs) {
      const result: BatchResult = {
        jobId: job.id,
        success: true,
      };
      job.resolve(result);
    }
  }

  /**
   * Clear queue
   */
  clear(): void {
    this.queue = [];
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /**
   * Get queue stats
   */
  stats(): { pending: number; maxSize: number; timeoutMs: number } {
    return {
      pending: this.queue.length,
      maxSize: this.maxSize,
      timeoutMs: this.timeoutMs,
    };
  }
}

/**
 * Create job batcher instance
 */
export function createJobBatcher(
  maxSize?: number,
  timeoutMs?: number,
): JobBatcher {
  return new JobBatcher(maxSize, timeoutMs);
}
