package filters

import (
	"image"
	"image/color"
	"math"
	"math/rand"
)

// Ambient renders an opaque, softly blended backdrop from the source palette.
func Ambient(src image.Image, width, height int) *image.NRGBA {
	return AmbientVariant(src, width, height, 0)
}

// AmbientVariant renders a deterministic variation; zero preserves the legacy layout.
func AmbientVariant(src image.Image, width, height int, seed int64) *image.NRGBA {
	width = min(max(width, 1), 512)
	height = min(max(height, 1), 512)
	palette := Palette(src, 3)
	if len(palette) == 0 {
		palette = []color.NRGBA{{R: 40, G: 40, B: 40, A: 255}}
	}
	out := image.NewNRGBA(image.Rect(0, 0, width, height))
	anchors := [][2]float64{{0.15, 0.15}, {0.85, 0.45}, {0.4, 0.95}}
	spread := 4.0
	if seed != 0 {
		rng := rand.New(rand.NewSource(seed))
		for i := range anchors {
			anchors[i] = [2]float64{0.1 + rng.Float64()*0.8, 0.1 + rng.Float64()*0.8}
		}
		spread = 2.5 + rng.Float64()*3
	}
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			u, v := float64(x)/float64(max(width-1, 1)), float64(y)/float64(max(height-1, 1))
			var r, g, b, total float64
			for i, c := range palette {
				dx, dy := u-anchors[i][0], v-anchors[i][1]
				w := math.Exp(-spread * (dx*dx + dy*dy))
				r += w * float64(c.R)
				g += w * float64(c.G)
				b += w * float64(c.B)
				total += w
			}
			// Darken the lower edge while retaining the original hue.
			scale := (0.68 - 0.28*v) / total
			out.SetNRGBA(x, y, color.NRGBA{R: uint8(r*scale), G: uint8(g*scale), B: uint8(b*scale), A: 255})
		}
	}
	return out
}
