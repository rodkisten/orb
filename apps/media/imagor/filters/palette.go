package filters

import (
	"image"
	"image/color"

	"github.com/vibrantgio/theme/imagecolor"
)

// Palette returns perceptually prominent colors with a bounded sampling budget.
func Palette(img image.Image, limit int) []color.NRGBA {
	if img == nil || limit <= 0 {
		return nil
	}
	candidates := imagecolor.ExtractWith(img, imagecolor.Options{
		Max: min(limit, 6), Samples: 4096,
	})
	result := make([]color.NRGBA, 0, len(candidates))
	for _, candidate := range candidates {
		result = append(result, candidate.Color)
	}
	return result
}
