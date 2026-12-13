package vinyl

import (
	"fmt"
	"math"

	"github.com/fogleman/gg"
)

// ColorStop is a normalized gradient position and color.
type ColorStop struct {
	Color    string  `json:"color"`
	Position float64 `json:"position"`
}

// GradientSpec describes a bounded multi-stop gradient.
type GradientSpec struct {
	Mode  string      `json:"mode"`
	Angle float64     `json:"angle,omitempty"`
	Stops []ColorStop `json:"stops"`
}

func (l Layer) validateGradientSpec() error {
	g := l.GradientSpec
	if g == nil {
		return nil
	}
	if l.Type == "text" || l.FillEnd != "" || l.FillMiddle != "" || l.Gradient != "" || l.Angle != 0 {
		return fmt.Errorf("conflicting gradient properties")
	}
	if (g.Mode != "linear" && g.Mode != "radial") || math.IsNaN(g.Angle) || math.IsInf(g.Angle, 0) || g.Angle < 0 || g.Angle > 360 || (g.Mode == "radial" && g.Angle != 0) || len(g.Stops) < 2 || len(g.Stops) > 16 {
		return fmt.Errorf("invalid gradient specification")
	}
	last := -1.0
	for _, s := range g.Stops {
		if math.IsNaN(s.Position) || s.Position < 0 || s.Position > 1 || s.Position <= last {
			return fmt.Errorf("invalid gradient stop position")
		}
		if _, err := parseColor(s.Color); err != nil {
			return err
		}
		last = s.Position
	}
	return nil
}

func paintGradientSpec(dc *gg.Context, l Layer) {
	g := l.GradientSpec
	l.Gradient, l.Angle = g.Mode, g.Angle
	gradient := shapeGradient(l)
	for _, s := range g.Stops {
		c, _ := parseColor(s.Color)
		gradient.AddColorStop(s.Position, c)
	}
	dc.SetFillStyle(gradient)
}
