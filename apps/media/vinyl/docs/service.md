# HTTP service and operations

## Local server

```sh
cd apps/media/vinyl
# Supply VINYL_TOKEN from a secure secret store (32–256 characters).
go run -mod=readonly ./cmd/vinyl-server
```

VINYL_ADDR defaults to 127.0.0.1:8010. The container sets 0.0.0.0:8010 internally. Keep the host binding private.

```sh
curl --fail http://127.0.0.1:8010/healthz
curl --fail -H "Authorization: Bearer $VINYL_TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary @examples/vinyl.json \
  http://127.0.0.1:8010/v1/render -o vinyl.png
```

| Route              | Contract                                                         |
| ------------------ | ---------------------------------------------------------------- |
| GET /healthz       | 204, unauthenticated liveness                                    |
| POST /v1/render    | Bearer token, JSON Scene v1, PNG response                        |
| GET /v1/render.png | Only registered by NewSignedHandler with independent signing key |

POST accepts JSON, not VinylScript. Compile DSL on a trusted boundary. Responses include no-store and nosniff on successful rendering. Invalid scene: 400; invalid credentials: 401; exhausted slots: 429; rendering failure: 500.

## Signed recipes

EncodeRecipe validates and serializes the scene as raw URL-safe base64, maximum 4096 characters. SignRecipe uses HMAC-SHA256 over the exact string `vinyl:recipe:v1\n<expires>\n<recipe>` (newline separators). Signature is raw base64url. Expiration is Unix seconds, strictly future and no more than 24 hours ahead at verification. Key must be at least 32 bytes and distinct from bearer token. GET requires exactly recipe, expires and sig query parameters. VerifyRecipe authenticates before decoding. Base64 is not encryption; avoid sensitive data in URLs.

The stock vinyl-server executable calls NewHandler, not NewSignedHandler: signed GET is a library capability, not enabled by an environment variable in the current executable.

## Container

```sh
docker build -t orb-vinyl .
docker run --rm --env VINYL_TOKEN -p 127.0.0.1:8010:8010 \
  --memory=384m --cpus=1.5 --cap-drop=ALL \
  --security-opt=no-new-privileges orb-vinyl
```

Multi-stage Go build, CGO disabled, scratch runtime, UID/GID 65532. Two concurrent renders shared across endpoints; 128 KiB request body; 8 KiB headers; read-header/read/write/idle timeouts 5/10/30/30 seconds. Do not increase limits without resource regression tests.

## Verification

```sh
go mod tidy -diff
go mod verify
go vet ./...
go test -mod=readonly -race ./...
go build -mod=readonly ./cmd/vinyl ./cmd/vinyl-server
```

Run on the VPS before deployment. Verify generated PNGs and inspect geometry/effects fixtures. For 401 check token injection without printing secrets; for 429 back off with bounded retries; for 400 inspect local Decode/Compile errors; for connection failure check private binding and container health. For build disk exhaustion inspect storage before retrying. Production routing, monitoring, quotas and rollback remain deployment integration work.
