# Example gallery

From the module root, render any example using:

```sh
go run ./cmd/vinyl -input examples/bento.vinyl -output bento.png
go run ./cmd/vinyl preview examples/bento.vinyl
```

| Example                                                    | Demonstrates                  |
| ---------------------------------------------------------- | ----------------------------- |
| [vinyl.json](../examples/vinyl.json)                       | JSON Scene                    |
| [cover](../examples/cover.vinyl)                           | Absolute composition          |
| [bento](../examples/bento.vinyl)                           | Nested grid and stacks        |
| [grid](../examples/grid.vinyl)                             | Equal tracks                  |
| [stack](../examples/stack.vinyl)                           | Overlapping shapes            |
| [relative](../examples/relative.vinyl)                     | Percentages and pixels        |
| [typography](../examples/typography.vinyl)                 | Font variants and alignment   |
| [gradients](../examples/gradients.vinyl)                   | Legacy gradient fields        |
| [gradient-functions](../examples/gradient-functions.vinyl) | Multi-stop gradient functions |
| [strokes](../examples/strokes.vinyl)                       | Outlines                      |
| [shadows](../examples/shadows.vinyl)                       | Soft elevation                |

These are source examples, not screenshots or newly verified render artifacts. Run the commands to generate the actual images.
