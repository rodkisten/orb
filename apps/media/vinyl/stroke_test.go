package vinyl

import (
	"context"
	"testing"
)

func TestInsetStroke(t *testing.T) {
	s := Scene{Version: 1, Width: 100, Height: 100, Layers: []Layer{
		{Type: "rect", X: 10, Y: 10, Width: 80, Height: 80, Fill: "#00000000", Stroke: "#ffffff", StrokeWidth: 8},
	}}
	img, err := Render(context.Background(), s)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range [][2]int{{5, 50}, {50, 50}} {
		if _, _, _, a := img.At(p[0], p[1]).RGBA(); a != 0 {
			t.Fatal("unexpected paint outside outline")
		}
	}
	if _, _, _, a := img.At(13, 50).RGBA(); a == 0 {
		t.Fatal("missing outline")
	}
	s.Layers[0].StrokeWidth = 50
	if s.Validate() == nil {
		t.Fatal("accepted oversized stroke")
	}
}
