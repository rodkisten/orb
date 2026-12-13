package script

import (
	"math"
	"testing"
)

func TestLinearLayoutGeometry(t *testing.T) {
	for _, tc := range []struct {
		name     string
		vertical bool
		want     []layoutBox
	}{
		{"row", false, []layoutBox{{45, 55, 20, 10}, {75, 55, 20, 10}}},
		{"column", true, []layoutBox{{60, 45, 20, 10}, {60, 65, 20, 10}}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := linearLayout(layoutBox{10, 20, 120, 80}, [][2]float64{{20, 10}, {20, 10}}, tc.vertical, 10, 10, "center", "center")
			if err != nil {
				t.Fatal(err)
			}
			if len(got) != len(tc.want) {
				t.Fatalf("got %d boxes, want %d", len(got), len(tc.want))
			}
			for i, b := range got {
				w := tc.want[i]
				if math.Abs(b.x-w.x)+math.Abs(b.y-w.y)+math.Abs(b.width-w.width)+math.Abs(b.height-w.height) > 0.001 {
					t.Errorf("box %d: got %+v, want %+v", i, b, w)
				}
			}
		})
	}
}

func TestLinearLayoutRejectsOverflow(t *testing.T) {
	_, err := linearLayout(layoutBox{0, 0, 100, 100}, [][2]float64{{90, 90}}, false, 10, 0, "start", "start")
	if err == nil {
		t.Fatal("expected overflow error")
	}
}
