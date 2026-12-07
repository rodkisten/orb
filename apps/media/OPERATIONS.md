# Media Engine operations

## VPS checkout

Use ~/code/orb-media on feat/media-engine, separate from existing Orb worktrees.

```bash
cd ~/code/orb-media
git switch feat/media-engine
git pull --rebase --autostash origin feat/media-engine
cd apps/media
pnpm install --no-frozen-lockfile
pnpm -r --if-present typecheck
pnpm -r --if-present test
```

Use the existing Cloudflare API token file if available: source ~/.config/rod/credentials/cloudflare.env. Verify with pnpm exec wrangler whoami from the appropriate Worker directory. No OAuth browser login needed. Do not print token values.

## Gateway

Bucket orb-media, binding MEDIA_BUCKET, prefixes originals/tenants/ and derived/. Worker orb-media-gateway custom domain media-storage.migos.club. workers.dev and previews disabled. Deploy from gateway/ using pnpm exec wrangler deploy. Existing secrets: MEDIA_SIGNING_KEY, MEDIA_ISSUER_TOKEN, MEDIA_SOURCE_TOKEN. Local .env.gateway holds generated credentials with mode 600; never overwrite existing values casually. Infisical migration pending. Use wrangler secret bulk ../.env.gateway only when provisioning or intentionally rotating.

## Imagor

From apps/media, .env contains IMAGOR_SECRET and MEDIA_SOURCE_HOST=media-storage.migos.club. Keep mode 600. docker compose up -d --build imagor. Container binds 127.0.0.1:8008 only. Pinned shumc/imagor digest in compose. Resource limits: 768 MiB, 1.5 CPU, 128 PIDs; no-new-privileges and dropped capabilities. HMAC SHA-256 URL-safe base64 signature retains trailing "="; source b64 encoding omits padding. Unsigned requests rejected. Gateway is allowed, external Google source returned 403 in smoke test. Redirect protection has not been independently verified.

## API rollout (pending)

Configure MEDIA_TENANTS_JSON (id, tokenHash, sourcePrefix), MEDIA_SOURCE_GATEWAY_URL, MEDIA_SOURCE_TOKEN, MEDIA_ISSUER_TOKEN, MEDIA_IMAGOR_URL and MEDIA_IMAGOR_SECRET. API R2 binding uses orb-media. Tenant raw tokens belong only to trusted clients; store hashes in API configuration. Proposed API domain media.migos.club; proposed Imagor domain media-imagor.migos.club. Verify DNS availability before creating. Candidate tunnel orb-host-kvm4, preserve existing ingress entries. Do not open public ingress before Access/service authentication and origin/redirect verification. API cache MISS now requires MEDIA_ACCESS_CLIENT_ID and MEDIA_ACCESS_CLIENT_SECRET Worker secrets and sends Cloudflare Access service-token headers. Provision a service-auth policy scoped to the Imagor hostname before enabling ingress. Verify unauthenticated denial and authenticated access. Never print these credentials.

## Smoke tests

- curl -fsS https://media-storage.migos.club/healthz returns ok.
- Upload a known PNG using wrangler r2 object put orb-media/originals/tenants/smoke/test.png --file /tmp/orb-media-test.png --content-type image/png --remote.
- POST Gateway /v1/source/sign with source token and fixture key. Expect 200.
- Sign Imagor path fit-in/64x64/filters:format(webp)/b64:{encoded signed URL}, using padded URL-safe HMAC. Request localhost:8008/{signature}/{path}. Expect 200 image/webp.
- Observed fixture result: 44 bytes, 390 ms. Not a photo benchmark.
- After API deploy, repeat same transform and check cached false then true; replace original and confirm invalidation. Verify cross-tenant rejection and expired signatures. Test concurrent requests and MP4 ranges.
- Clean up smoke fixture and derivatives when no longer needed.

## Recovery

Check docker compose ps and docker compose logs --tail=50 imagor. Check Gateway health and Worker logs without logging signed URLs or credentials. 403 from Imagor may indicate signature padding or source restriction; 406 from healthz as image is expected. Roll back code to known-good deployment rather than rotate secrets blindly. Do not restart unrelated tunnels. Keep existing DNS routes intact.

## Release gates

VPS typecheck and tests; protected tunnel; redirect/SSRF verification; real API HIT/MISS; concurrent request coordination; bounded source uploads and content validation; credential management; monitoring and rate limits. Video dispatch, retention policy and Jardim migration remain pending.

## Access provisioning (2026-12-07)

The private API Worker, R2 and SQLite coordinator are provisioned. The renderer hostname `media-imagor.migos.club` is routed through `orb-host-kvm4` to localhost:8008 with mandatory Access JWT validation. The sole service-auth policy uses `orb-media-renderer`. Access client bindings are installed. Keep API domain unpublished until anonymous denial, authenticated rendering, signed delivery and cache reuse are verified. Remaining API bindings must use the existing VPS gateway and Imagor credentials, not regenerated values. Coordinator identity excludes the source ETag to serialize requests across source replacement; cache keys still include ETag.
