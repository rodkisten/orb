package main

import (
	"bytes"
	"context"
	"fmt"
	"image/png"
	"strconv"

	"github.com/cshum/imagor"
	vips "github.com/cshum/vipsgen/v2/vips818"
	"github.com/rodkisten/orb/apps/media/imagor/filters"
)

// ambientFilter replaces a bounded static image with its palette backdrop.
func ambientFilter(ctx context.Context, img *vips.Image, _ imagor.LoadFunc, args ...string) (bool, error) {
	var seed int64
	if len(args) > 1 {
		return false, fmt.Errorf("ambient takes at most one seed")
	}
	if len(args) == 1 && args[0] != "" {
		value, err := strconv.ParseInt(args[0], 10, 64)
		if err != nil || value < 0 || value > 7 {
			return false, fmt.Errorf("ambient seed must be between 0 and 7")
		}
		seed = value
	}
	if err := ctx.Err(); err != nil {
		return false, err
	}
	w, h := img.Width(), img.Height()
	if w < 1 || h < 1 || w > 512 || h > 512 || img.PageHeight() != h {
		return false, fmt.Errorf("ambient requires a static image up to 512x512")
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
	if err := png.Encode(&output, filters.AmbientVariant(source, w, h, seed)); err != nil {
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
