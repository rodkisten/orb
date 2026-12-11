package filters

import (
	"fmt"
	"image"
)

// PaletteHex returns the same prominent colors used by the ambient renderer,
// encoded as CSS-compatible RGB values in extraction order.
func PaletteHex(img image.Image, limit int) []string {
	colors := Palette(img, limit)
	result := make([]string, 0, len(colors))
	for _, c := range colors {
		result = append(result, fmt.Sprintf("#%02x%02x%02x", c.R, c.G, c.B))
	}
	return result
}
