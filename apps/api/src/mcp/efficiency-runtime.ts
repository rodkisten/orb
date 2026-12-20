import { Observer } from '../../../../core/efficiency/observe.ts';
import { Telemetry, type MetricPoint } from '../../../../core/efficiency/telemetry.ts';
import { setGitCacheObserver } from './cached-git-api.ts';

/**
 * Efficiency observability for the API worker.
 *
 * Counters live in an `Observer`; a `Telemetry` sink receives them only when
 * `ORB_EFFICIENCY_METRICS` names one. Nothing is sent by default — an
 * undeclared destination is never guessed — and no background timer is created
 * because a serverless isolate must not hold one.
 */
const observer = new Observer();
let telemetry: Telemetry | undefined;
let initialised = false;
let installed = false;

/**
 * Resolve the sink for a configured target. Unknown values yield `undefined`
 * so a typo can never send metrics somewhere unintended.
 */
function sinkFor(target: string): ((points: MetricPoint[]) => void) | undefined {
  if (target !== 'log') return undefined;
  return (points) => {
    // One structured JSON line keeps the platform log parseable.
    console.log(JSON.stringify({ kind: 'orb.efficiency', metrics: points }));
  };
}

function ensureInstalled(): void {
  if (installed) return;
  installed = true;
  setGitCacheObserver(({ operation, hit }) => {
    observer.other(hit ? 'gitCacheHit' : 'gitCacheMiss', operation);
  });
}

/**
 * Initialise reporting once per isolate. `ORB_EFFICIENCY_METRICS=log` emits a
 * structured log line per flush; unset or unknown values leave reporting off.
 * Counters are always collected, so `efficiencySnapshot()` stays accurate.
 */
export function initEfficiencyMetrics(env: { ORB_EFFICIENCY_METRICS?: string } | object): void {
  ensureInstalled();
  if (initialised) return;
  initialised = true;
  const target = (env as { ORB_EFFICIENCY_METRICS?: string }).ORB_EFFICIENCY_METRICS ?? '';
  const sink = sinkFor(target);
  if (!sink) return;
  telemetry = new Telemetry({ sink, enabled: true });
}

/** Read-only view of the counters collected in this isolate. */
export function efficiencySnapshot(): {
  metrics: ReturnType<Observer['getMetrics']>;
  gitCache: { hits: Record<string, number>; misses: Record<string, number> };
  dropped: number;
} {
  return {
    metrics: observer.getMetrics(),
    gitCache: {
      hits: {
        commit: observer.custom('gitCacheHit', 'commit'),
        tree: observer.custom('gitCacheHit', 'tree'),
        blob: observer.custom('gitCacheHit', 'blob'),
      },
      misses: {
        commit: observer.custom('gitCacheMiss', 'commit'),
        tree: observer.custom('gitCacheMiss', 'tree'),
        blob: observer.custom('gitCacheMiss', 'blob'),
      },
    },
    dropped: telemetry?.stats().dropped ?? 0,
  };
}

/**
 * Flush the current counters to the configured sink, if any. Called at a tool
 * boundary so a long-lived isolate reports without a timer.
 */
export function flushEfficiencyMetrics(): void {
  if (!telemetry) return;
  const { gitCache } = efficiencySnapshot();
  for (const [operation, hits] of Object.entries(gitCache.hits)) {
    if (hits) telemetry.counter('gitCacheHit', hits, { operation });
  }
  for (const [operation, misses] of Object.entries(gitCache.misses)) {
    if (misses) telemetry.counter('gitCacheMiss', misses, { operation });
  }
  telemetry.flush();
}

/** Test seam: the observer backing this module. */
export function efficiencyObserver(): Observer {
  return observer;
}
