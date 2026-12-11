# VinylScript

Status: proposed language specification, not yet implemented.

VinylScript (.vinyl) is a declarative, bounded design language compiled into the existing Scene IR. No arbitrary code execution, filesystem access, or network access.

## MVP grammar

```ebnf
document = "canvas" integer "x" integer block EOF ;
block = "{" { statement } "}" ;
statement = identifier ":" value [ ";" ] | identifier [ string ] block ;
value = number | color | string | identifier ;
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

## Compiler stages

Lexer with source spans; recursive descent parser; typed AST; semantic validation; lowering into Scene; existing raster renderer. Bound input bytes, tokens, nesting depth and node count. No evaluation of arbitrary expressions.

## Future extensions (not MVP)

- Row, column, stack, grid, padding, gap, alignment and relative units.
- Gradient functions, borders, strokes, shadows and transforms.
- Typed template parameters, variables and reusable components without unbounded recursion.
- Trusted asset IDs and font registry.
- Canonical formatter, diagnostics with source ranges, syntax highlighting and editor integration.
- Signed URL transport: compile source on an authenticated boundary, then encode/sign the validated Scene. Large sources use stored content-addressed recipes. Do not expose signing secrets to browsers.

The current renderer only supports absolute geometry and embedded Go fonts. Future syntax must not be accepted silently until its semantics are implemented.
