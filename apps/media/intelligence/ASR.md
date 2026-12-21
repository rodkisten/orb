# Private audio transcription

The Orb Media ASR profile runs Faster Whisper on the VPS in a separate offline-model container. It does not share the OCR process or require a third-party speech API. The HTTP server accepts one inference at a time.

## Configuration

- Provision a compatible Faster Whisper / CTranslate2 model in an administrator-selected directory; validate the model provenance and checksum before mounting it. Set ASR_MODEL_DIR to that directory. The bind mount is read-only and must be readable by UID 65532.
- Provide ASR_SERVICE_TOKEN through the VPS secret store (at least 32 characters). Set ASR_LANGUAGE to pt (default) or auto. Never commit the token.
- Run the Compose asr profile with the speech service. Port 8010 binds only to loopback; the service also joins the existing rod-edge network. Configure a private Cloudflare Tunnel origin for speech:8080 and an Access service-token policy before routing traffic.
- Configure the Worker with MEDIA_ASR_URL (HTTPS origin), MEDIA_ASR_TOKEN (same service token), MEDIA_ASR_ACCESS_CLIENT_ID and MEDIA_ASR_ACCESS_CLIENT_SECRET. MEDIA_ASR_PROFILE defaults to pt-v1; change it when changing model or language to invalidate derivative cache.
- No additional public Worker route or unauthenticated ingress is needed. The existing Orb Media tenant authentication precedes lookup of the R2 key.

## Request and result

POST /v1/audio/transcribe accepts a JSON object with an original tenant-owned R2 key. The Worker validates that key, content type, size and source revision, then sends the audio to the private ASR endpoint POST /v1/transcribe. Both use bearer authentication. Results include schemaVersion, engine, language and segments containing ordinal, startMs, endMs and body.

The source limit is 24 MiB and the engine accepts audio up to 30 minutes; response JSON is limited to 512,000 bytes and 4,000 segments. The Worker has a 105-second request timeout. Long inference is not yet guaranteed to complete within that window: use short recordings until a durable asynchronous provider job protocol is available. A successful result is cached in a tenant-scoped private R2 derivative keyed by source revision and profile.

The service health endpoint checks only whether the configured model directory exists, not whether model inference is successful. Validate an actual synthetic spoken clip through the Worker before enabling any application integration. The current HTTP tests mock inference; they do not prove model availability or production ingress.

## Status

Source implementation and tests are separate from provisioning. No model installation, service start, tunnel change or production deployment is implied by this document. The Jardim still requires a durable job queue, database persistence, playback UI and search integration.
