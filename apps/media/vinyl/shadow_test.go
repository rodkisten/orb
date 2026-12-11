package vinyl

import (
	"testing"

	"github.com/fogleman/gg"
)

func TestGaussianShadow(t *testing.T) {
	dc := gg.NewContext(100, 100)
	l := Layer{Type: "rect", X: 30, Y: 30, Width: 40, Height: 40, Shadow: &ShadowSpec{Blur: 5, Color: "#000000ff"}}
	paintShadow(dc, l)
	_, _, _, near := dc.Image().At(27, 50).RGBA()
	_, _, _, center := dc.Image().At(50, 50).RGBA()
	_, _, _, far := dc.Image().At(0, 50).RGBA()
	if near == 0 || near >= center || far != 0 {
		t.Fatalf("unexpected alpha profile: far=%d near=%d center=%d", far, near, center)
	}
}
