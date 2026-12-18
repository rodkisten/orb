# Error Catcher → Telemetry

Shared performance and error tracking for the Migos ecosystem.

> Status: architecture specification. The existing private `@rodkisten/error-catcher` v0.0.1 remains supported. All new APIs and examples below are proposed until implemented, tested and released. No production rollout is implied.

## Goals and scope

- Fast incremental delivery, starting with the existing package rather than a rewrite.
- One instrumentation API, multiple destinations: Rustrak (Sentry-compatible) and PostHog.
- Performance and error tracking only. No behavioral analytics, session replay, feature flags or automatic collection of application content.
- Support TypeScript, TSX, JavaScript and MJS, browser, Node, Cloudflare Workers, React 19, RSC, MCP and userscripts.
- Preserve existing consumers, privacy policies, debug IDs and sourcemaps.

## Existing implementation

The current package exports the root, browser, vite, debug-id and cloudflare entry points and depends on Sentry Browser 10 and esbuild. It is private. External repositories need a versioned package distribution before migration.

### Debug metadata

The dependency-free `@rodkisten/error-catcher/debug-id` entry point exports
`safeDebugImages` and `workerCodePath`. Use the same path policy for stack
frames and debug images. Preserve exact allowed paths and SDK-generated IDs;
never invent an ID or attach one to unrelated frames.

Service-specific privacy rules remain with each consumer. This module does
not initialize an SDK, upload artifacts, or perform symbolication.

## Target architecture

```text
Application / compiler / framework integrations
  -> shared runtime: context, sampling, errors, spans, metrics
  -> bounded asynchronous export queue
     -> Sentry SDK / Rustrak
     -> PostHog SDK / OTLP (where verified)
  -> Orb diagnostic correlation
```

Evolve toward `@rodkisten/telemetry`, retaining error-catcher as a compatibility facade. Do not rename or remove the current package before migration tests. Proposed subpath exports: core, compiler, vite, browser, node, cloudflare, react, rsc, mcp, userscript, metrics, testing, adapters/sentry, adapters/posthog, adapters/otlp. Runtime-specific entry points must not import unrelated runtimes.

OpenTelemetry is an optional infrastructure standard, not a mandatory application dependency. Reuse the existing Sentry tracing provider when compatible; never register competing providers or duplicate fetch instrumentation. Verify OTLP endpoints, authentication, supported signals, SDK compatibility and billing before enabling exporters. Do not assume Rustrak implements every Sentry capability.

## Public API (proposed)

```ts
import { traced, telemetry } from '@rodkisten/telemetry';

export const getAlbum = traced('spotify.album.fetch', async (id: string) => spotify.getAlbum(id));

const album = await telemetry.startSpan('spotify.album.fetch', () => spotify.getAlbum(id));

telemetry.captureException(error, {
  tags: { service: 'jardim', component: 'resonance' },
});

telemetry.metrics.histogram('spotify.cache.duration', duration);
```

Support synchronous and asynchronous functions, preserve this, arguments, return values, thrown error identity and rejection semantics. Do not convert synchronous functions into promises. Preserve context across supported async boundaries; unsupported runtimes must degrade explicitly. Disabled tracing should take a cheap fast path. Telemetry failure must never replace an application error.

## Compile-time annotations (proposed)

```ts
/**
 * @telemetry.trace resonance.album
 * @telemetry.capture
 * @telemetry.sample 0.25
 */
export async function loadAlbum(id: string) {
  return spotify.getAlbum(id);
}

/** @telemetry.ignore */
export function normalizeString(value: string) {
  return value.trim().toLowerCase();
}
```

Support TS, TSX, JS and MJS through a Vite-compatible AST transform. Evaluate Oxc tooling before choosing a parser; do not use regex to rewrite code. Support named functions, methods and arrow functions with explicit rules; reject unsupported forms with actionable diagnostics. Validate unknown tags and invalid sampling rates. Detect explicit traced wrappers to prevent duplicate spans. Ignore takes precedence. Preserve directives (including use client/use server), source maps, debug IDs and module boundaries. No implicit argument or return capture. Provide an opt-out and a transform manifest for inspection. Programmatic API remains available without the compiler.

## React 19 and RSC

```tsx
import { Profile } from '@rodkisten/telemetry/react';

<Profile name="resonance.album">
  <AlbumDetails />
</Profile>;
```

Optional @telemetry.profile annotation generates an appropriate Profiler boundary, not a wrapper around the component function. Measure render actualDuration, baseDuration, mount/update phase and commits using supported React APIs. Detailed profiling requires a suitable profiling build; keep disabled in normal production. Do not claim complete flame graphs from Profiler callbacks alone.

Track Web Vitals (LCP, INP, CLS, TTFB), long tasks where supported, navigation and explicitly instrumented transitions/Suspense boundaries. Hydration and streaming measurements must identify their actual observable boundaries; do not equate component invocation with full render time. RSC instrumentation runs on the server, with separate client entry points and no accidental server SDK imports into client bundles. Validate TanStack Start and Cloudflare integration without Playwright.

## MCP / Orb

Instrument the central registry rather than every tool manually. Use stable low-cardinality tool names. Trace authentication, validation, dispatch, queue wait, Worker-to-Host Agent calls, worktree preparation, dependency installation, execution, serialization and response. Correlate jobs, retries, cancellations and timeouts. Propagate W3C trace context across authorized internal boundaries and queue metadata; validate incoming context. Record duration, status, payload byte counts, throughput and concurrency, never raw tool input/output, command lines, credentials or environment values. Distinguish queue time from execution time and avoid counting expected cancellations as exceptions.

## Userscripts / X3

```ts
import { traced, captureException } from '@rodkisten/telemetry/userscript';

export const sendRelay = traced('x3.relay.send', async (event) => relay.send(event));
```

Browser-safe, tree-shakeable runtime without Node, React or server OTLP dependencies. Support injected fetch or GM_xmlhttpRequest transport only when granted and restricted to an approved endpoint; document @grant and @connect requirements. Prefer a controlled first-party ingestion endpoint with validation, rate limiting and no embedded privileged secrets. Never bypass CSP or browser permissions. Track relay latency, retries, mount duration and errors using allowlisted metadata. Do not collect X content, usernames, GraphQL payloads, cookies or tokens. Avoid global monkey patches and duplicate initialization on SPA navigation. Bounded memory queue, backoff, best-effort flush and drop counters; no persistent private payloads. Test with mocked GM APIs and plain browser transport.

## Context and privacy

Required context: service, environment (development/preview/production), version, release, commit_sha, correlation_id. Optional trace_id, span_id and session_id only when needed and privacy-safe. Use stable operation names, not IDs or URLs containing user data. Sanitize at capture and export, allowlist attributes, strip URL queries, secrets, headers, bodies, notes, prompts and third-party content. Preserve existing debug metadata policy. No session replay or behavioral autocapture. Review retention and GeoIP before production.

## Configuration (proposed defaults)

```ts
export default defineTelemetry({
  service: 'orb',
  environment: 'production',
  tracing: {
    enabled: true,
    sampleRate: 0.05,
    maxSpansPerTrace: 100,
    slowThresholdMs: 500,
  },
  errors: {
    enabled: true,
    sampleRate: 1,
    deduplicate: true,
    captureArguments: false,
    captureReturnValues: false,
  },
  react: {
    webVitals: true,
    profiling: false,
    renderTracking: false,
    longTasks: true,
  },
  mcp: {
    enabled: true,
    captureInput: false,
    captureOutput: false,
    trackPayloadSize: true,
    trackQueueTime: true,
  },
  transport: {
    strategy: 'batch',
    flushIntervalMs: 5000,
    maxBatchSize: 100,
    maxQueueSize: 1000,
    failOpen: true,
  },
});
```

Head sampling is the initial default. Tail sampling of slow traces requires retaining sufficient spans until a decision; do not promise recovery of discarded traces. Error capture is independent, subject to rate limits and deduplication. Use bounded queues, export timeouts, retry budgets and jitter. Never await network export on the application critical path. Workers should use supported lifecycle mechanisms such as waitUntil when available; browser/userscript unload delivery is best effort.

## Destinations and dashboards

Rustrak remains the existing error destination. PostHog receives performance spans, supported metrics and optionally deduplicated exceptions after validation. Preserve releases and sourcemaps; verify actual symbolication in each destination. Orb correlates incidents using trace/correlation/debug IDs. PostHog organization migos currently has one project (316925); filter by service and environment. Verify APM billing separately from analytics, logs and exception quotas.

Dashboard targets: p50/p95/p99 latency, request rate, error rate, slow operations, cache hit rate, queue wait, React Web Vitals and MCP tool latency. Error views group by service, release and fingerprint. Monitor telemetry itself: queue depth, dropped spans, export failures, retry count, CPU and memory. Avoid recursive telemetry on exporter failures.

## Fast implementation and acceptance gates

1. Inspect current exports, consumers and tests; preserve existing behavior.
2. Deliver dependency-light core, traced/startSpan, error capture, fake exporter and userscript transport; run targeted tests immediately.
3. Add verified Sentry/PostHog adapters and a smoke test with synthetic non-private data.
4. Add MCP registry integration and X3 pilot; verify actual received traces and exceptions.
5. Add AST annotations and React/RSC integration in small independently tested increments.
6. Publish versioned package and migrate consumers incrementally; keep rollback path and existing error-catcher imports.

Run package tests and typecheck on the VPS for every implementation batch:

```bash
pnpm --filter @rodkisten/error-catcher test
pnpm --filter @rodkisten/error-catcher typecheck
```

Use repository Oxfmt/Oxlint and existing CI conventions. Add targeted tests for sync/async semantics, this binding, exceptions, sampling, nested context, duplicate spans, sanitization, queue overflow, exporter failure, userscript transport, compiler fixtures and sourcemap preservation. React tests must distinguish render and commit; MCP tests must distinguish queue and execution latency. Use fake clocks and exporters for deterministic fast tests. No external network in unit tests.

Benchmark enabled vs disabled on the same VPS/runtime, with warmup and repeated runs. Initial proposed budgets: p95 latency overhead <=2%, CPU <=3%, memory <=5%, dependency-light browser core <=5 KB gzip (excluding optional SDKs), zero blocking export requests, zero semantic changes and duplicate spans. Report absolute and relative results; these are targets, not measured achievements. Do not claim production readiness without verified results.

## Existing rollout requirements

- Validate the shared contract in Orb CI and on the VPS.
- Migrate Worker consumers without changing their privacy policies.
- Publish a versioned package before migrating external repositories.
- Confirm a real event resolves to original source in Rustrak.

## Definition of done

A versioned compatible package, passing targeted tests and VPS typecheck, measured overhead, documented runtime limitations, successful synthetic ingestion and symbolication, and a verified X3/Orb pilot. Keep production profiling disabled until explicitly enabled and benchmarked.
