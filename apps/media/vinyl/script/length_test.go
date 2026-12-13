package script

import (
	"math"
	"os"
	"testing"
)

func TestRelativeGeometry(t *testing.T) {
	for _, tc := range []struct {
		name   string
		source string
		want   []layoutBox
	}{
		{"canvas", `canvas 800x400 { rect { x: 10%; y: 25%; width: 50%; height: 50%; radius: 8px; fill: #ffffff } }`, []layoutBox{{80, 100, 400, 200}}},
		{"stack", `canvas 800x400 { stack { x: 10%; y: 10%; width: 80%; height: 80%; rect { x: 25%; y: 25%; width: 50%; height: 50%; fill: #ffffff } } }`, []layoutBox{{240, 120, 320, 160}}},
		{"row", `canvas 400x200 { row { padding: 20px; gap: 10px; rect { width: 50%; height: 100%; fill: #ffffff } rect { width: 25%; height: 50%; fill: #ffffff } } }`, []layoutBox{{20, 20, 180, 160}, {210, 20, 90, 80}}},
		{"grid stack", `canvas 400x200 { grid { rows: 1; columns: 2; stack { rect { x: 10%; y: 10%; width: 80%; height: 80%; fill: #ffffff } } } }`, []layoutBox{{20, 20, 160, 160}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			scene, err := Compile(tc.source)
			if err != nil {
				t.Fatal(err)
			}
			if len(scene.Layers) != len(tc.want) {
				t.Fatalf("unexpected layer count: %d", len(scene.Layers))
			}
			for i, l := range scene.Layers {
				w := tc.want[i]
				if math.Abs(l.X-w.x)+math.Abs(l.Y-w.y)+math.Abs(l.Width-w.width)+math.Abs(l.Height-w.height) > 0.001 {
					t.Errorf("layer %d: got %+v, want %+v", i, l, w)
				}
			}
		})
	}
}

func TestRejectInvalidLengths(t *testing.T) {
	for _, source := range []string{
		`canvas 100x100 { rect { width: 101%; height: 50% } }`,
		`canvas 100x100 { rect { width: -1%; height: 50% } }`,
		`canvas 100x100 { rect { width: 25%%; height: 50% } }`,
		`canvas 100x100 { rect { width: 50%; height: 50%; radius: 10% } }`,
		`canvas 100x100 { row { gap: 10%; rect { width: 20; height: 20 } } }`,
		`canvas 100x100 { grid { columns: 2px; rect {} } }`,
		`canvas 100x100 { grid { rect { width: 50% } } }`,
		`canvas 100x100 { text "Test" { width: 100%; height: 100%; lineSpacing: 1px } }`,
	} {
		if _, err := Compile(source); err == nil {
			t.Errorf("accepted invalid length: %s", source)
		}
	}
}

func TestRelativeExample(t *testing.T) {
	source, err := os.ReadFile("../examples/relative.vinyl")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Compile(string(source)); err != nil {
		t.Fatal(err)
	}
}
