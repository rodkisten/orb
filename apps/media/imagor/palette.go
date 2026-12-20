package main

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/png"

	"github.com/cshum/imagor"
	vips "github.com/cshum/vipsgen/v2/vips818"
	"github.com/rodkisten/orb/apps/media/imagor/filters"
)

// paletteFilter encodes prominent RGB colors in a lossless opaque raster.
func paletteFilter(ctx context.Context, img *vips.Image, _ imagor.LoadFunc, args ...string) (bool, error) {
	if len(args) != 0 && !(len(args) == 1 && args[0] == "") {
		return false, fmt.Errorf("palette takes no arguments")
	}
	if err := ctx.Err(); err != nil {
		return false, err
	}
	w, h := img.Width(), img.Height()
	if w < 1 || h < 1 || w > 512 || h > 512 || img.PageHeight() != h {
		return false, fmt.Errorf("palette requires a static image up to 512x512")
	}
	probe, err := img.Copy(nil)
	if err != nil {
		return false, err
	}
	defer probe.Close()
	if err := probe.Colourspace(vips.InterpretationSrgb, nil); err != nil {
		return false, err
	}
	if err := probe.ThumbnailImage(64, &vips.ThumbnailImageOptions{Size: vips.SizeDown}); err != nil {
		return false, err
	}
	raw, err := probe.PngsaveBuffer(nil)
	if err != nil {
		return false, err
	}
	source, err := png.Decode(bytes.NewReader(raw))
	if err != nil {
		return false, err
	}
	var output bytes.Buffer
	if err := png.Encode(&output, paletteRaster(source, w, h)); err != nil {
		return false, err
	}
	overlay, err := vips.NewPngloadBuffer(output.Bytes(), nil)
	if err != nil {
		return false, err
	}
	defer overlay.Close()
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if err := img.Colourspace(vips.InterpretationSrgb, nil); err != nil {
		return false, err
	}
	if err := img.Composite2(overlay, vips.BlendModeOver, nil); err != nil {
		return false, err
	}
	return true, nil
}

// paletteRaster stores the count in the first pixel and up to six RGB colors
// in the next pixels. All pixels are opaque to avoid blending with the source.
func paletteRaster(source image.Image, w, h int) *image.NRGBA {
	out := image.NewNRGBA(image.Rect(0, 0, w, h))
	colors := filters.Palette(source, min(6, max(0, w*h-1)))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			i := y*w + x
			c := color.NRGBA{A: 255}
			if i == 0 {
				c.R = uint8(len(colors))
			} else if i <= len(colors) {
				c = colors[i-1]
				c.A = 255
			}
			out.SetNRGBA(x, y, c)
		}
	}
	return out
}
