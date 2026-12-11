package script

import "testing"

func TestGradientFunction(t *testing.T) {
	s, err := Compile(`canvas 100x100 { rect { width: 100; height: 100; fill: gradient(90deg, #000000, #ff0000, #ffffff) } }`)
	if err != nil {
		t.Fatal(err)
	}
	g := s.Layers[0].GradientSpec
	if g == nil || len(g.Stops) != 3 || g.Stops[1].Position != 0.5 {
		t.Fatal("incorrect gradient stops")
	}
}
