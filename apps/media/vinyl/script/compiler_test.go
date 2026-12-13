package script

import (
	"bytes"
	"context"
	"image/png"
	"testing"

	"github.com/rodkisten/orb/apps/media/vinyl"
)

func TestCompileRender(t *testing.T) {
	scene, err := Compile(`canvas 120x100 {
		background: #101020
		rect { x: 10; y: 10; width: 100; height: 80; fill: #ff0000 }
		text "Vinyl" { x: 10; y: 10; width: 100; height: 80; size: 24; color: #ffffff }
	}`)
	if err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	if err := vinyl.EncodePNG(context.Background(), &out, scene); err != nil {
		t.Fatal(err)
	}
	img, err := png.Decode(&out)
	if err != nil {
		t.Fatal(err)
	}
	if img.Bounds().Dx() != 120 || img.Bounds().Dy() != 100 {
		t.Fatal("incorrect dimensions")
	}
}

func TestRejectInvalidScript(t *testing.T) {
	for _, source := range []string{
		`canvas 0x100 {}`,
		`canvas 100x100 { background: #fff }`,
		`canvas 100x100 { background: #ffffff; background: #000000 }`,
		`canvas 100x100 { column {} }`,
		`canvas 100x100 { rect { width: 20; height: 20; unknown: 1 } }`,
		`canvas 100x100 { text "unterminated }`,
		`canvas 100x100 { rect {`,
	} {
		if _, err := Compile(source); err == nil {
			t.Errorf("accepted invalid source: %s", source)
		}
	}
}
