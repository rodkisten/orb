package vinyl

import (
	"context"
	"testing"
)

func TestExternalRadialFocal(t *testing.T) {
	g := &GradientSpec{Mode: "radial", Focal: &RadialFocal{X: -0.1, Y: 0.3, Radius: 0.7}, Stops: []ColorStop{{Color: "#ff0000", Position: 0}, {Color: "#000000", Position: 1}}}
	s := Scene{Version: 1, Width: 100, Height: 100, Layers: []Layer{{Type: "rect", Width: 100, Height: 100, Fill: "#ff0000", GradientSpec: g}}}
	img, err := Render(context.Background(), s)
	if err != nil {
		t.Fatal(err)
	}
	left, _, _, _ := img.At(0, 30).RGBA()
	right, _, _, _ := img.At(99, 30).RGBA()
	if left <= right {
		t.Fatal("expected stronger color near the external left focal point")
	}
	g.Focal.Radius = 0
	if s.Validate() == nil {
		t.Fatal("accepted zero radius")
	}
}
