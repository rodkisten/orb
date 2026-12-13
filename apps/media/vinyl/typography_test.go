package vinyl

import (
	"context"
	"image"
	"math"
	"testing"
)

func TestTextVerticalAlignment(t *testing.T) {
	var tops []int
	for _, align := range []string{"top", "center", "bottom"} {
		scene := Scene{Version: 1, Width: 240, Height: 220, Layers: []Layer{
			{Type: "text", X: 20, Y: 10, Width: 200, Height: 180, Text: "Vinyl", Fill: "#ffffff", FontSize: 28, Font: "bold-italic", Align: "center", Valign: align},
		}}
		img, err := Render(context.Background(), scene)
		if err != nil {
			t.Fatal(err)
		}
		bounds := textInkBounds(img)
		if bounds.Empty() || !bounds.In(image.Rect(20, 10, 220, 190)) {
			t.Fatalf("%s: unexpected ink bounds %v", align, bounds)
		}
		tops = append(tops, bounds.Min.Y)
	}
	if !(tops[0] < tops[1] && tops[1] < tops[2]) {
		t.Fatalf("vertical alignment did not move text: %v", tops)
	}
}

func TestTextLineSpacing(t *testing.T) {
	var heights []int
	for _, spacing := range []float64{1, 2} {
		scene := Scene{Version: 1, Width: 240, Height: 220, Layers: []Layer{
			{Type: "text", Width: 240, Height: 220, Text: "Vinyl\nVinyl", Fill: "#ffffff", FontSize: 28, Font: "italic", LineSpacing: spacing},
		}}
		img, err := Render(context.Background(), scene)
		if err != nil {
			t.Fatal(err)
		}
		heights = append(heights, textInkBounds(img).Dy())
	}
	if heights[0] <= 0 || heights[1] <= heights[0] {
		t.Fatalf("line spacing did not increase text height: %v", heights)
	}
}

func TestInvalidTypography(t *testing.T) {
	for _, layer := range []Layer{
		{Valign: "middle"},
		{Font: "unknown"},
		{LineSpacing: -1},
		{LineSpacing: 4},
		{LineSpacing: math.NaN()},
	} {
		layer.Type, layer.Fill, layer.Text = "text", "#ffffff", "Vinyl"
		layer.Width, layer.Height, layer.FontSize = 120, 100, 24
		if err := layer.validate(); err == nil {
			t.Fatalf("accepted invalid typography: %+v", layer)
		}
	}
}

func textInkBounds(img image.Image) image.Rectangle {
	var ink image.Rectangle
	for y := img.Bounds().Min.Y; y < img.Bounds().Max.Y; y++ {
		for x := img.Bounds().Min.X; x < img.Bounds().Max.X; x++ {
			_, _, _, alpha := img.At(x, y).RGBA()
			if alpha != 0 {
				ink = ink.Union(image.Rect(x, y, x+1, y+1))
			}
		}
	}
	return ink
}
