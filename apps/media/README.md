# Orb Media Engine

Shared media infrastructure for Orb, Jardim and future tenants. Imported from rodverse/rodverse@0ed660a090ff42da46d708af474e3c4804387962. Cloudflare and our VPS only; no Google Cloud.

## Status as of 2026-12-07

| Component | Status |
| --- | --- |
| R2 orb-media | Provisioned, private |
| orb-media-gateway | Deployed, three secrets confirmed |
| media-storage.migos.club | HTTPS health check confirmed |
| Imagor | VPS localhost:8008, signed requests and source allowlist tested |
| API | Implemented on feat/media-engine, not deployed |
| Variant cache | Implemented, CI passed before latest documentation |
| Conditional writes | Implemented, CI passed |
| Durable Object singleflight | Implemented on branch; runtime validation pending |
| Video renderer | Imported, thumbnail mode implemented, not deployed |
| Jardim integration | Pending |

## Architecture

```mermaid
flowchart LR
  C[Tenant backend] --> A[Media API Worker]
  A --> R[(Private R2)]
  A --> G[Gateway Worker]
  A -. protected ingress pending .-> I[Imagor VPS]
  I --> G
  G --> R
  C -->|signed delivery URL| G
```

API authenticates tenant bearer tokens by SHA-256 hash and restricts originals to originals/tenants/{tenant}/. Gateway holds R2 credentials through a binding, not public bucket access. Imagor downloads short-lived signed source URLs and transforms images. API persists derivatives and returns signed Gateway delivery URLs. Video renderer is a separate FFmpeg process, not yet connected to job dispatch.

## Repository layout

- api/src/index.ts: tenant auth, presets, source signing, transform orchestration and delivery.
- api/src/presets.ts: favicon, thumbnail, preview, cover, backdrop, placeholder, blur.
- api/src/variant-key.ts: versioned tenant-scoped SHA-256 identity including source ETag and transform.
- api/src/variant-cache.ts: R2 cache lookup, bounded render response, ETag recheck and conditional write.
- gateway/src/index.ts: authenticated source and signed delivery, MP4 single-byte ranges.
- video/src/render.ts: FFmpeg story and thumbnail processing.
- compose.yaml and imagor.Dockerfile: pinned VPS image and resource limits.
- .github/workflows/media-check.yml (repository root): isolated media CI.

## HTTP contracts

All POST requests require the appropriate bearer token. Never expose issuer or source tokens to browser clients.

| Service | Endpoint | Purpose |
| --- | --- | --- |
| API | GET /healthz | Health |
| API | POST /v1/source/sign | Tenant-scoped temporary source URL |
| API | POST /v1/image/transform | Preset or explicit transform |
| Gateway | GET /healthz | Health |
| Gateway | POST /v1/source/sign | Trusted source URL issuer |
| Gateway | GET or HEAD /v1/source/{key} | Private original |
| Gateway | POST /v1/sign | Trusted derivative URL issuer |
| Gateway | GET or HEAD /v1/media/{key} | Signed derivative delivery |

Example API request: {"key":"originals/tenants/jardim/photo.png","preset":"thumbnail"}. Alternatively use transform with width, height, quality, format and fit; do not combine preset and transform. Width/height 1–4096, max 16 million pixels, quality 30–95, formats webp/avif/jpeg/png, fit contain/cover. Cache-enabled response: {"url":"https://media-storage.migos.club/v1/media/...","expires":1796657400,"cached":true} (illustrative). Source URLs expire in 60 seconds, delivery defaults to 300 seconds (Gateway accepts up to 3600).

## Cache

Identity includes version, tenant, source key, source ETag, normalized transform and format. Keys: derived/{tenant}/v1/{sha256}.{format}. HIT skips source signing and Imagor. MISS signs source, fetches Imagor with redirect:error and timeout, checks MIME and bounds output to 16 MiB, rechecks original ETag and conditionally writes (etagDoesNotMatch "*"). Conditional writes prevent overwrite, not duplicate processing. Old variants are not automatically garbage-collected. MIME validation is not full byte validation. A Durable Object per variant serializes requests, rechecks R2, and releases the queue on failure. The Wrangler binding and SQLite migration are configured. Admission is capped at 16 active/waiting requests per object; waiting requests time out after 40 seconds. Runtime concurrency validation is pending.

## Security and deployment

See [Operations](OPERATIONS.md) for installation, credentials, smoke tests, and rollout gates. Never expose Imagor before verifying ingress protection and redirect behavior. Current API has a legacy signed Imagor URL fallback if R2 binding is absent; production configuration must include the binding. Keep API tokens server-side. No secrets in Git, logs or screenshots.

## Validation and history

See [Implementation history](HISTORY.md). CI success is not a VPS typecheck or production end-to-end API validation.
