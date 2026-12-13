package script

import "testing"

func TestCompileTypography(t *testing.T) {
	scene, err := Compile(`canvas 400x400 {
		text "Vinyl" { width: 400; height: 400; size: 64; font: bold-italic; align: center; valign: bottom; lineSpacing: 1.6; color: #ffffff }
	}`)
	if err != nil {
		t.Fatal(err)
	}
	layer := scene.Layers[0]
	if layer.Font != "bold-italic" || layer.Align != "center" || layer.Valign != "bottom" || layer.LineSpacing != 1.6 {
		t.Fatalf("unexpected typography: %+v", layer)
	}
}
