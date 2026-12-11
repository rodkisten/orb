package script

import (
	"math"
	"testing"
)

func TestGridCompile(t *testing.T) {
	scene, err := Compile([]byte(`canvas 220x220 {
		grid {
			rows: 2; columns: 2; padding: 10; gap: 20
			rect { fill: #ff0000 }
			rect { fill: #00ff00 }
			rect { fill: #0000ff }
			rect { fill: #ffffff }
		}
	}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(scene.Layers) != 4 {
		t.Fatalf("expected four layers, got %d", len(scene.Layers))
	}
	for i, layer := range scene.Layers {
		x, y := float64(10+i%2*110), float64(10+i/2*110)
		if math.Abs(layer.X-x)+math.Abs(layer.Y-y)+math.Abs(layer.Width-90)+math.Abs(layer.Height-90) > 0.001 {
			t.Errorf("unexpected cell %d: %+v", i, layer)
		}
	}
}

func TestGridCapacity(t *testing.T) {
	for _, tc := range [][3]int{{0, 2, 1}, {2, 2, 5}, {128, 128, 1}} {
		if _, err := gridLayout(layoutBox{0, 0, 220, 220}, tc[0], tc[1], tc[2], 10, 20); err == nil {
			t.Errorf("expected capacity error for %v", tc)
		}
	}
}
