# 💿 Vinyl — Design as Code

Vinyl is Orb Media's browser-free declarative raster composition engine. Imagor transforms existing media; Vinyl creates new compositions from validated design descriptions. The Go module is independent and outputs PNG.

## Quick start

Requires Go 1.26.0 or compatible newer toolchain.

```sh
cd apps/media/vinyl
go mod download
go test -mod=readonly ./...
go run -mod=readonly ./cmd/vinyl -input examples/cover.vinyl -output cover.png
go run -mod=readonly ./cmd/vinyl -input examples/vinyl.json -output scene.png
```

For terminal previews, install Chafa and run `go run ./cmd/vinyl preview examples/bento.vinyl`.

## Documentation

- [VinylScript language](docs/language.md): syntax, geometry, layout, typography and effects.
- [Scene and Go API](docs/scene.md): versioned JSON contract and embedding.
- [Architecture](docs/architecture.md): compiler, renderer, dependencies and integration boundaries.
- [HTTP service and operations](docs/service.md): authentication, recipes, Docker, validation and troubleshooting.
- [Example gallery](docs/examples.md): runnable designs.
- [Engineering policy](AGENTS.md): library-first development and verification.

## Status

Implemented: JSON and VinylScript input, rectangles, ellipses, text, row/column flex layout, grid, stack, relative geometry, gradients, strokes, shadows, PNG output, terminal preview, private HTTP rendering and opt-in signed-recipe handler.

Not established by this module: production deployment, tenant-scoped Media API, R2 asset loading, palette extraction, procedural grain, configurable off-center radial focal points, SVG/PDF output, external fonts or complex-script shaping. These must not be advertised as available.

Source baseline: `4c252515bbf06437a33ee5f3219068bd15f81561`. Documentation describes the merged implementation, not a deployment attestation.
