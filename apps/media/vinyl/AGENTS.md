# Vinyl engineering instructions

## Mandatory: library-first

Vinyl is a declarative design engine, not a reimplementation of established graphics algorithms. Before implementing any capability, search for existing Go libraries, inspect their actual API and evaluate maintenance, license, security, correctness, resource usage and deployment compatibility. Prefer existing dependencies and standard-library functionality first, then established external libraries. Do not write custom layout, typography, image processing, encoding, charting or other mature algorithms merely to avoid a dependency.

Use the selected library for the corresponding capability unless a concrete incompatibility is documented. Any custom replacement must explain the alternatives evaluated, why they fail, and the maintenance and testing cost. Obtain maintainer approval before replacing an adopted engine or introducing a substantial custom algorithm.

## Dependency roadmap

These are preferred candidates, not a claim that every dependency has already been installed or approved. Verify actual module paths, versions, licenses and APIs before integration.

| Capability                      | Preferred library                              |
| ------------------------------- | ---------------------------------------------- |
| Flexbox, Grid, intrinsic sizing | github.com/SCKelemen/layout (candidate v1.4.0) |
| Raster drawing                  | github.com/fogleman/gg                         |
| Vector drawing, SVG, PDF        | github.com/tdewolff/canvas                     |
| Image primitives and fonts      | golang.org/x/image                             |
| Text shaping                    | github.com/go-text/typesetting                 |
| Graphemes and line breaking     | github.com/rivo/uniseg                         |
| Embedded fonts                  | github.com/go-fonts/liberation                 |
| Image resizing and filters      | github.com/disintegration/imaging              |
| Blending and effects            | github.com/anthonynsimon/bild                  |
| Procedural noise                | github.com/ojrac/opensimplex-go                |
| SVG rasterization               | github.com/srwiley/oksvg                       |
| WebP                            | github.com/gen2brain/webp                      |
| AVIF                            | github.com/gen2brain/avif                      |
| Static charts                   | gonum.org/v1/plot                              |
| QR codes and barcodes           | github.com/boombuler/barcode                   |
| WAV decoding                    | github.com/go-audio/wav                        |
| Markdown parsing                | github.com/yuin/goldmark                       |
| File watching                   | github.com/fsnotify/fsnotify                   |
| Syntax highlighting             | github.com/alecthomas/chroma/v2                |

Use the existing VinylScript lexer, parser, AST, semantic validation and Scene IR. These are project-specific responsibilities. Reevaluate parser libraries only if justified. Keep third-party APIs behind focused adapters; do not expose their types in the public DSL or Scene contract. Replace the existing custom linear layout implementation with the selected layout library after compatibility and regression checks. Avoid parallel implementations of the same capability.

## Integration and verification

- Pin immutable versions in go.mod and commit go.sum. Never depend on a floating branch.
- Introduce dependencies when used; review transitive dependencies and avoid unnecessary upgrades or duplicate engines.
- Verify licenses, vulnerabilities, CGO requirements, Go compatibility, and scratch/nonroot container support. Prefer pure Go and retain the Cloudflare/VPS deployment architecture.
- Preserve bounded input, dimensions, nesting, rendering budgets, concurrency, authentication and signed recipe validation. Treat external assets as untrusted; do not enable arbitrary network or filesystem access.
- Test adapters against real library APIs, geometry regression fixtures, rendering fixtures and malformed input. Run gofmt, go mod tidy when integrations are complete, go mod verify, go vet ./..., and go test ./...; validate on the VPS before deployment.
- Document library choices, versions and limitations in the project documentation. Never claim a feature is implemented or validated merely because its dependency was installed.
