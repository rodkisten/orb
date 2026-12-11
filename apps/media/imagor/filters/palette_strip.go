package filters

import (
	"image"
	"image/color"
)

// PaletteStrip encodes up to six prominent colors as opaque pixels.
// Lossless PNG transport preserves the exact RGB values.
func PaletteStrip(source image.Image) *image.NRGBA {
	colors := Palette(source, 6)
	out := image.NewNRGBA(image.Rect(0, 0, 6, 1))
	for i, c := range colors {
		out.SetNRGBA(i, 0, color.NRGBA{R: c.R, G: c.G, B: c.B, A: 255})
	}
	return out
}
