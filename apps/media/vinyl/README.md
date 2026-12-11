# 💿 Operation Vinyl

Vinyl is Orb Media's declarative image creation engine. Imagor remains responsible for transformations of existing media; Vinyl produces new raster compositions without a browser or external asset fetching.

## Run

```sh
cd apps/media/vinyl
go mod download
go test -mod=readonly ./...
go run -mod=readonly ./cmd/vinyl -input examples/vinyl.json -output vinyl.png
```

The v1 scene contract uses pixel coordinates and ordered layers: `rect` (including rounded corners), `ellipse`, and `text` (wrapped and clipped to its box). Shapes accept a solid `fill` or a diagonal gradient with `fillEnd`. Colors use #RRGGBB or #RRGGBBAA. Text uses embedded Go regular, bold, italic or bold-italic fonts, horizontal and vertical alignment, and configurable line spacing. No external files or URLs are accepted by the renderer.

Preview the typography example with the existing CLI: `go run ./cmd/vinyl preview examples/typography.vinyl`.

## Private service

```sh
docker build -t orb-vinyl .
docker run --rm --env VINYL_TOKEN -p 127.0.0.1:8010:8010 \
  --memory=384m --cpus=1.5 --cap-drop=ALL --security-opt=no-new-privileges orb-vinyl
curl --fail -H "Authorization: [REDACTED] $VINYL_TOKEN" \
  -H "Content-Type: application/json" -d @examples/vinyl.json \
  http://127.0.0.1:8010/v1/render -o vinyl.png
```

Set VINYL_TOKEN via a secure secret store (32–256 characters). The renderer limits the canvas to 8 million pixels, each dimension to 4096, layers to 128, JSON body to 128 KiB, text to 4096 bytes per layer, total painting to 64 million layer pixels, aggregate text to 16 KiB, and concurrent HTTP renders to two. The endpoint returns PNG bytes and is deliberately private.

## Roadmap

- Trusted asset provider for tenant-scoped Media/R2 images; no arbitrary URLs.
- Declarative row/column layout and reusable templates.
- More typography, gradients, strokes, shadows and vector export.
- Media Worker tenant authentication, quotas, cache and derivative storage.
- Jardim social cards, Vitral carousels, music artwork and Open Graph previews.

The service is not deployed by this module alone. No existing Media routes or containers are changed.
