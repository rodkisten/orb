package script

import "testing"

func TestShadowFunction(t *testing.T) {
	s, err := Compile(`canvas 100x100 { rect { width: 80; height: 80; shadow: shadow(0px, 12px, 24px, #00000080) } }`)
	if err != nil {
		t.Fatal(err)
	}
	if g := s.Layers[0].Shadow; g == nil || g.Y != 12 || g.Blur != 24 {
		t.Fatal("incorrect shadow")
	}
}
