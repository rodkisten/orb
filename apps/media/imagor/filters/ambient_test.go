package filters

import (
	"image"
	"image/color"
	"testing"
)

func TestAmbient(t *testing.T) {
	src := image.NewNRGBA(image.Rect(0, 0, 16, 16))
	for y := 0; y < 16; y++ {
		for x := 0; x < 16; x++ {
			src.SetNRGBA(x, y, color.NRGBA{R: 240, G: 20, B: 30, A: 255})
		}
	}
	out := Ambient(src, 192, 192)
	if out.Bounds().Dx() != 192 || out.Bounds().Dy() != 192 {
		t.Fatal("unexpected dimensions")
	}
	c := out.NRGBAAt(96, 96)
	if c.R <= c.G || c.R <= c.B || c.A != 255 {
		t.Fatalf("expected opaque red backdrop, got %v", c)
	}
	if Ambient(nil, 9999, 0).Bounds() != image.Rect(0, 0, 512, 1) {
		t.Fatal("dimensions must be bounded")
	}
	if len(Palette(image.NewNRGBA(image.Rect(0, 0, 8, 8)), 3)) != 0 {
		t.Fatal("transparent image must have no palette")
	}
}
