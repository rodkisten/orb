# 🪐 ORBservatório

> Unified observability for Orb, Media, Jardim and the VPS. Architecture record, 2026-12-13.

## Status and evidence

Discovery shipped in [51a147df](https://github.com/rodkisten/orb/commit/51a147df31eb95e27d8c6db925b916f1cc81489d). VPS validation: 146 host-agent tests passed (including two inventory tests), ten workspace typechecks passed. Runtime activation remains unverified. Dozzle v11.5.0 mounts /var/run/docker.sock; Docker context default. Sixteen running containers observed. Inventory currently runs at Host Agent startup, not continuously.

## Architecture

```mermaid
flowchart TD
  D[Docker native logs] --> Z[Existing Dozzle]
  J[System and user journald] --> B[Scoped log bridge]
  W[Cloudflare Workers] --> T[Tail Worker]
  T --> Q[Delivery queue]
  Q --> I[Authenticated VPS ingest]
  I --> B
  E[Orb job events] --> B
  B --> Z
  E --> R[Rustrak exceptions]
```

## Coverage

| Source                                                    | Transport                 | Status                                          |
| --------------------------------------------------------- | ------------------------- | ----------------------------------------------- |
| Imagor, OCR, ORBrowser, Prisma Browser, Rustrak, BuildKit | Docker local/json-file    | Containers confirmed; Dozzle display unverified |
| Vinyl palette, ambient and noise generation               | Orb Media instrumentation | Runtime location to verify                      |
| Video, waveform, media cache                              | Orb Media instrumentation | Runtime location to verify                      |
| Host Agent                                                | User journald             | Bridge pending                                  |
| Runner, MCP, Machine Gateway, Host Tunnel, Runner Tunnel  | System journald           | Bridge pending                                  |
| Orb API, Media API, Media Gateway, Jardim API             | Cloudflare Tail Worker    | Pending; verify deployed worker names           |
| Queues, Durable Objects, job engine                       | Structured events         | Pending                                         |

## Event contract

JSONL version 1: timestamp (UTC ISO 8601), service, environment, level, event, message, traceId, requestId, jobId, durationMs, attributes. Correlation IDs optional when unavailable. Never log authorization, cookies, secrets, signed URL query strings, raw private media, OCR text or user content. Allowlist attributes; bound event size; redact before persistence and transmission. Dozzle is live viewing; Rustrak handles exceptions; Rodlog renders terminal output; Beszel handles infrastructure metrics.

## Delivery and security

Use existing Dozzle; no second instance. No Docker socket in bridge containers. Dedicated host collector with fixed unit allowlist; system journal access requires an explicitly reviewed privileged installation, not broadening Rod's groups. Separate user journal collector. Persist cursors atomically; bounded spool and retry with backoff; document at-least-once delivery and duplicates. Per-service streams via restricted local transport; bounded Docker logging rotation. Tail Worker must not recursively tail itself or ingest; queue batching, authenticated TLS ingest, replay protection, payload limits and explicit drop metrics. Validate Cloudflare product limits and deployment configuration before enabling. Never expose ingest publicly without authentication.

## Implementation sequence

1. Discovery: published; verify live Host Agent and Dozzle visibility.
2. Log Bridge: fixed unit mapping, collector, redaction, cursor, rotation, Compose and tests.
3. Media: locate Vinyl and instrument Imagor, palette, ambient, noise, cache, OCR and waveforms; use synthetic fixtures.
4. Cloudflare: inventory actual Workers, Tail Worker, queue, ingest, failure handling and replay tests.
5. Orb events: correlate jobs, retries and queue failures; add scoped read-only MCP log search.
6. Production: atomic main commits, intermediate [skip ci], final [deploy], VPS typecheck, smoke tests and rollback evidence.

## Acceptance

Each source emits a synthetic event visible in Dozzle with correct service and correlation ID. Restart resumes cursor; outage recovers bounded backlog; secret fixtures never reach output; invalid auth rejected; no recursive logging; no changes to existing Dozzle configuration without review. Record commit SHA, test output, deployment SHA and per-source smoke evidence. Historical failed upgrade units are not current outages. Do not claim production completion without evidence.
