package filters

import (
	"image"
	"image/color"
	"image/draw"
	"regexp"
	"testing"
)

func TestPaletteHex(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 64, 64))
	draw.Draw(img, img.Bounds(), image.NewUniform(color.NRGBA{R: 220, G: 40, B: 80, A: 255}), image.Point{}, draw.Src)
	got := PaletteHex(img, 6)
	if len(got) == 0 || len(got) > 6 {
		t.Fatalf("unexpected palette size: %d", len(got))
	}
	for _, value := range got {
		if !regexp.MustCompile("^#[0-9a-f]{6}$").MatchString(value) {
			t.Fatalf("invalid RGB color: %q", value)
		}
	}
	if len(PaletteHex(nil, 6)) != 0 || len(PaletteHex(img, 0)) != 0 {
		t.Fatal("invalid input must return an empty palette")
	}
}
