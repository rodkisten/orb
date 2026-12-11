package vinyl

import (
	"fmt"
	"image"
	"image/draw"
	"math"

	"github.com/fogleman/gg"
	xdraw "golang.org/x/image/draw"
)

// ShadowSpec describes a bounded soft shadow.
type ShadowSpec struct {
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
	Blur  float64 `json:"blur"`
	Color string  `json:"color"`
}

func (l Layer) validateShadow() error {
	s := l.Shadow
	if s == nil {
		return nil
	}
	if l.Type == "text" || math.IsNaN(s.X) || math.IsNaN(s.Y) || math.IsNaN(s.Blur) || math.Abs(s.X) > 128 || math.Abs(s.Y) > 128 || s.Blur < 0 || s.Blur > 32 {
		return fmt.Errorf("invalid shadow")
	}
	_, err := parseColor(s.Color)
	return err
}

func paintShadow(dc *gg.Context, l Layer) {
	s := l.Shadow
	c, _ := parseColor(s.Color)
	pad := math.Ceil(s.Blur * 3)
	w, h := int(math.Ceil(l.Width+2*pad)), int(math.Ceil(l.Height+2*pad))
	if w <= 0 || h <= 0 {
		return
	}
	// Bound temporary allocations independently of the canvas.
	scale := math.Min(1, 256/float64(max(w, h)))
	mask := gg.NewContext(max(1, int(math.Ceil(float64(w)*scale))), max(1, int(math.Ceil(float64(h)*scale))))
	mask.Scale(scale, scale)
	mask.SetColor(c)
	if l.Type == "ellipse" {
		mask.DrawEllipse(pad+l.Width/2, pad+l.Height/2, l.Width/2, l.Height/2)
	} else {
		mask.DrawRoundedRectangle(pad, pad, l.Width, l.Height, l.Radius)
	}
	mask.Fill()
	// Resample the mask at a blur-dependent resolution for a soft edge.
	var source image.Image = mask.Image()
	if s.Blur > 0 {
		factor := math.Max(1, s.Blur*scale)
		low := image.NewRGBA(image.Rect(0, 0, max(1, int(float64(source.Bounds().Dx())/factor)), max(1, int(float64(source.Bounds().Dy())/factor))))
		xdraw.CatmullRom.Scale(low, low.Bounds(), source, source.Bounds(), draw.Src, nil)
		source = low
	}
	dst := image.Rect(int(math.Floor(l.X+s.X-pad)), int(math.Floor(l.Y+s.Y-pad)), int(math.Floor(l.X+s.X-pad))+w, int(math.Floor(l.Y+s.Y-pad))+h)
	xdraw.ApproxBiLinear.Scale(dc.Image().(draw.Image), dst, source, source.Bounds(), draw.Over, nil)
}
