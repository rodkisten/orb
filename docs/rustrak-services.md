# Rustrak: Orb services

All server-side telemetry is error-only and restricted to `https://errors.migos.club`.
Use the existing Orb project DSN (`RUSTRAK_DSN`); optionally choose a dedicated
project per service. The server never exports the original error message, request
headers/body, signed URLs, job output, OCR content or audio transcripts.
Events are grouped by service, source and HTTP status. No release is sent unless
it is a full Git SHA. Missing or invalid DSN disables transport.

| Service | Transport | Configuration |
| --- | --- | --- |
| orb-api | Sentry Cloudflare SDK | GitHub variable RUSTRAK_API_DSN or RUSTRAK_DSN |
| orb-web-edge | Sentry Cloudflare SDK | GitHub variable RUSTRAK_WEB_EDGE_DSN or RUSTRAK_DSN |
| orb-preview-gateway | Sentry Cloudflare SDK | GitHub variable RUSTRAK_PREVIEW_DSN or RUSTRAK_DSN |
| orb-media-api, orb-media-gateway | Sentry Cloudflare SDK | Worker binding RUSTRAK_DSN |
| orb-mcp | Sentry Node SDK | Infisical /orb RUSTRAK_MCP_DSN or RUSTRAK_DSN |
| orb-runner | Sentry envelope API | RUSTRAK_RUNNER_DSN or RUSTRAK_DSN |
| orb-host-agent | Sentry envelope API | RUSTRAK_HOST_DSN or RUSTRAK_DSN |
| orb-media-video | Sentry Node SDK | RUSTRAK_VIDEO_DSN or RUSTRAK_DSN |
| orb-media-ocr | Sentry Python SDK | RUSTRAK_OCR_DSN or RUSTRAK_DSN |
| orb-media-asr | Sentry Python SDK | RUSTRAK_ASR_DSN or RUSTRAK_DSN |
| orb-media-imagor | Sentry Go SDK (panic capture) | RUSTRAK_IMAGOR_DSN or RUSTRAK_DSN |

The standalone Runner and Host Agent releases retain their dependency-free
transport. Deploy/restart each service through its ordinary release pipeline,
provide its DSN via the existing secret mechanism, and verify a controlled
test error in Rustrak. Do not expose an unauthenticated test-error route.
