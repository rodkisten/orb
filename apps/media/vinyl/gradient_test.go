package vinyl

import (
	"context"
	"testing"
)

func TestLinearGradientDirection(t *testing.T) {
	s := Scene{Version: 1, Width: 100, Height: 100, Layers: []Layer{
		{Type: "rect", Width: 100, Height: 100, Fill: "#ff0000", FillEnd: "#0000ff", Gradient: "linear", Angle: 90},
	}}
	img, err := Render(context.Background(), s)
	if err != nil {
		t.Fatal(err)
	}
	r, _, b, _ := img.At(5, 50).RGBA()
	if r <= b {
		t.Fatal("expected red on left")
	}
	r, _, b, _ = img.At(95, 50).RGBA()
	if b <= r {
		t.Fatal("expected blue on right")
	}
	s.Layers[0].Angle = 361
	if s.Validate() == nil {
		t.Fatal("accepted invalid angle")
	}
}
