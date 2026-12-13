# VinylScript

Status: implemented core grammar, primitives, row, column, grid, stack, gradients, strokes and shadows.

VinylScript (.vinyl) is a declarative, bounded design language compiled into the existing Scene IR. No arbitrary code execution, filesystem access, or network access.

## MVP grammar

```ebnf
document = "canvas" integer "x" integer block EOF ;
block = "{" { statement } "}" ;
statement = identifier ":" value [ ";" ] | identifier [ string ] block ;
value = number | length | color | string | identifier ;
length = number ( "px" | "%" ) ;
```

Whitespace separates tokens; semicolons are optional between properties. Strings use JSON escaping. Colors are #RRGGBB or #RRGGBBAA. MVP nodes: rect, ellipse, text. Canvas accepts background. Layer properties map to existing Scene fields; text accepts a string argument, size maps to fontSize, color maps to fill. Unknown or duplicate properties are errors. Dimensions and resource budgets are validated by Scene.Validate.

## Example (MVP)

```vinyl
canvas 800x800 {
  background: #171717
  text "Hello Vinyl" {
    x: 80
    y: 80
    width: 640
    height: 200
    size: 64
    color: #ffffff
    font: bold
  }
}
```

## Lengths and relative geometry

Bare geometry numbers and explicit `px` are equivalent. The suffix must be attached to the number.
Percentages (0–100) apply to `x`, `y`, `width`, and `height`. Horizontal values resolve
against the containing box width, vertical values against its height. At the root,
the containing box is the canvas. In rows and columns, sizes are relative to the
parent's content box after padding, before gap and flex adjustment. In stacks,
coordinates are local to the stack. Grid children fill their tracks; use a nested
stack to position relative to a cell, rather than percentage dimensions on a direct grid child.

`padding`, `gap`, `radius` and text `size` accept pixels only. Canvas dimensions,
grid counts, flex factors and line spacing remain unitless. Other suffixes are rejected.
Resolution uses the existing SCKelemen/units v1.2.1 dependency behind a DSL adapter;
the layout engine and Scene IR still receive pixels. See `examples/relative.vinyl`.

## Typography

Text supports embedded Go font variants: `regular` (default), `bold`, `italic` and `bold-italic`.
Horizontal `align` is `left`, `center` or `right`. Vertical `valign` is `top` (default), `center` or `bottom`.
`lineSpacing` is a multiplier of the font's line height, between 0.8 and 3 (default or zero: 1.15).
Wrapping is delegated to gg; overflow is clipped and vertically oversized text starts at the top.
Complex-script shaping and font fallback are not implemented.

See `examples/typography.vinyl`.

## Compiler stages

Lexer with source spans; recursive descent parser; typed AST; semantic validation; lowering into Scene; existing raster renderer. Bound input bytes, tokens, nesting depth and node count. No evaluation of arbitrary expressions.

## Future extensions (not MVP)

- Expanded layout controls and further length units.
- Additional effects, transforms and configurable gradient focal points.
- Typed template parameters, variables and reusable components without unbounded recursion.
- Trusted asset IDs and font registry.
- Canonical formatter, diagnostics with source ranges, syntax highlighting and editor integration.
- Signed URL transport: compile source on an authenticated boundary, then encode/sign the validated Scene. Large sources use stored content-addressed recipes. Do not expose signing secrets to browsers.

The Scene IR uses absolute pixel geometry and embedded Go fonts. Future syntax must not be accepted silently until its semantics are implemented.

## Layout reference

Row and column use explicit positive child width and height. Container padding and gap default to zero. Align accepts start, center, end; justify additionally accepts space-between. Child grow and shrink are nonnegative flex factors, default zero. Direct layout children cannot specify x or y. Grid uses rows and columns (1–128), equal tracks and padding/gap; grid alignment and flex factors are not supported. Stack overlays children in declaration order.

```vinyl
canvas 640x360 {
  row {
    padding: 20; gap: 20; align: center; justify: center
    rect { width: 200; height: 200; fill: #7048b8; radius: 24 }
    ellipse { width: 200; height: 200; fill: #e8a4ce }
  }
}
```

## Effects

Shapes accept solid fill, legacy fillEnd/fillMiddle with gradient linear or radial and angle, or functional gradients. Do not mix functional and legacy gradient fields. The following syntax is used by the checked-in examples:

```vinyl
canvas 800x800 {
  background: #171923
  grid {
    rows: 1; columns: 2; padding: 32; gap: 24
    rect { radius: 24; fill: gradient(135deg, #171923, #7048b8, #e8a4ce) }
    rect { radius: 24; fill: radial(#ffffff 0%, #7048b8 40%, #171923 100%) }
  }
}
```

Stroke uses stroke and strokeWidth (pixels). Shadow uses shadow(x, y, blur, color), for example shadow(0px, 24px, 24px, #000000a6). See [Scene limits](scene.md) and [example gallery](examples.md). Text does not support shape effects. No arbitrary CSS, JavaScript, network requests or file reads are available.
