# Architecture

```mermaid
flowchart LR
  DSL[VinylScript] --> Lexer --> Parser --> AST --> Compiler
  JSON[JSON scene] --> Decode
  Compiler --> Scene
  Decode --> Scene
  Scene --> Validate --> Renderer --> PNG
```

## Source map

| Component               | Files                                                                        |
| ----------------------- | ---------------------------------------------------------------------------- |
| Contract and validation | scene.go, decode.go                                                          |
| Raster renderer         | render.go                                                                    |
| Effects                 | gradient.go, gradient_spec.go, stroke.go, shadow.go                          |
| DSL front end           | script/lexer.go, script/parser.go, script/compiler.go                        |
| Layout                  | script/container.go, layout.go, grid.go, stack.go, length.go (under script/) |
| DSL effects             | script/gradient.go, script/shadow.go                                         |
| Transport               | recipe.go, signature.go, server.go                                           |
| Entrypoints             | cmd/vinyl, cmd/vinyl-server                                                  |

The compiler lowers layout and relative units into absolute pixel layers. The renderer does not interpret layout or execute source code. The parser rejects duplicate and unknown properties; validation bounds resource use. The parser permits depth up to 16 and 129 blocks including the root.

## Dependencies

| Module                 | Version | Responsibility              |
| ---------------------- | ------- | --------------------------- |
| SCKelemen/layout       | 1.4.0   | Flex positioning            |
| SCKelemen/units        | 1.2.1   | Relative length adapter     |
| fogleman/gg            | 1.3.0   | Raster drawing and wrapping |
| disintegration/imaging | 1.6.2   | Gaussian shadow blur        |
| golang.org/x/image     | 0.45.0  | Fonts and image primitives  |

Shadow masks are downscaled to a maximum dimension of 256 before blur and compositing. Keep third-party types behind adapters and preserve the Scene contract. Follow [AGENTS.md](../AGENTS.md) and the [Go dependency guide](https://go.dev/doc/modules/managing-dependencies).

## Proposed Orb Media integration (not implemented here)

Imagor extracts a trusted asset palette. A tenant-authenticated Media Worker selects a versioned composition recipe, calls private Vinyl, stores the PNG derivative in R2 and returns a scoped asset reference. Cache identity should include tenant, input digest, recipe version and renderer version. Jardim should consume the prepared asset rather than execute a renderer on the client.

For Atmosfera, configurable focal points outside the left edge and subtle grain require explicit renderer support or a separate compositing stage; current radial gradients alone do not establish these capabilities. Never expose service credentials or signing keys to the browser. No public deployment or Worker integration is implied by merging this module.
