# Scene v1 and Go API

Scene is the absolute-pixel intermediate representation shared by JSON and VinylScript. Layers paint in array order, back to front.

```json
{
  "version": 1,
  "width": 640,
  "height": 360,
  "background": "#171923",
  "layers": [
    {
      "type": "rect",
      "x": 24,
      "y": 24,
      "width": 592,
      "height": 312,
      "radius": 24,
      "fill": "#312e81"
    },
    {
      "type": "text",
      "x": 48,
      "y": 120,
      "width": 544,
      "height": 100,
      "fill": "#ffffff",
      "text": "Vinyl",
      "fontSize": 64,
      "font": "bold",
      "align": "center",
      "valign": "center"
    }
  ]
}
```

## Fields

| Field                                | Contract                                                        |
| ------------------------------------ | --------------------------------------------------------------- |
| version                              | Must equal 1                                                    |
| width, height                        | Positive integer pixels; each <=4096, combined <=8 million      |
| background                           | Optional hex color                                              |
| layers                               | At most 128                                                     |
| type                                 | rect, ellipse, text                                             |
| x, y, width, height                  | Finite pixel geometry; positive sizes                           |
| fill                                 | Required #RRGGBB or #RRGGBBAA                                   |
| radius                               | 0 to half the shorter side                                      |
| fillEnd, fillMiddle, gradient, angle | Legacy shape gradient fields                                    |
| gradientSpec                         | mode, angle and 2–16 strictly increasing normalized color stops |
| stroke, strokeWidth                  | Shape-only; positive width <= half shorter side                 |
| shadow                               | Shape-only object with x/y offsets (±128), blur (0–32), color   |
| text, fontSize                       | UTF-8, <=4096 bytes, size 8–256                                 |
| font                                 | regular, bold, italic, bold-italic                              |
| align, valign                        | left/center/right; top/center/bottom                            |
| lineSpacing                          | 0 for default 1.15, otherwise 0.8–3                             |

GradientSpec cannot be combined with legacy gradient properties or text. Its stops contain color and position (0–1). Radial angle must be zero. Text cannot use strokes or shadows. Geometry magnitudes are bounded by 4096. Aggregate visible layer area is bounded by 64 million pixels and aggregate text by 16 KiB.

## Embed in Go

```go
package main

import (
 "context"
 "log"
 "os"
 "github.com/rodkisten/orb/apps/media/vinyl"
 "github.com/rodkisten/orb/apps/media/vinyl/script"
)

func main() {
 scene, err := script.Compile(`canvas 320x240 {
   background: #171923
   rect { x: 20; y: 20; width: 280; height: 200; fill: #7048b8 }
 }`)
 if err != nil { log.Fatal(err) }
 if err := vinyl.EncodePNG(context.Background(), os.Stdout, scene); err != nil {
   log.Fatal(err)
 }
}
```

Use Decode(reader) for JSON, Scene.Validate for validation, EncodePNG for PNG streaming to an io.Writer. EncodeRecipe and DecodeRecipe transport validated scenes as bounded base64url. See [service](service.md) for signing. The renderer accepts no arbitrary external assets.

### Radial focal geometry

Optional gradientSpec.focal accepts x and y in normalized layer coordinates (-2 to 2) and radius in layer diagonals (greater than zero, at most 4). For a left-edge atmosphere use x=-0.1, y=0.3, radius=0.7. Omitting focal preserves existing radial behavior. JSON only; DSL support is pending.
