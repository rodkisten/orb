# Offline runner build

The first atomic runner release `11ac7ab7e5ae5536df89b5715a8a4f8679e57c0a` passed typecheck (job `b76586a2-d4b5-490a-9da4-7a16edd5999b`, exit 0). Build job `efaf8a1d-9cc3-4d20-a2da-6d61e7150e33` failed because SDK generation requires `apps/api/openapi.json`, which is absent from the checkout. Both jobs confirmed cleanup.

SDK build now typechecks the existing generated sources; `pnpm --filter @orb/sdk generate` remains explicit and requires the OpenAPI input. This does not verify schema freshness. A deterministic offline schema export and drift check remain necessary.
