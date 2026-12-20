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
	Mode  string       `json:"mode"`
	Angle float64      `json:"angle,omitempty"`
	Stops []ColorStop  `json:"stops"`
	Focal *RadialFocal `json:"focal,omitempty"`
}

// RadialFocal uses normalized layer coordinates and a radius relative to the diagonal.
type RadialFocal struct {
	X      float64 `json:"x"`
	Y      float64 `json:"y"`
	Radius float64 `json:"radius"`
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
	if f := g.Focal; f != nil {
		if g.Mode != "radial" || math.IsNaN(f.X) || math.IsNaN(f.Y) || math.IsNaN(f.Radius) || math.Abs(f.X) > 2 || math.Abs(f.Y) > 2 || f.Radius <= 0 || f.Radius > 4 {
			return fmt.Errorf("invalid radial focal geometry")
		}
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
	if f := g.Focal; f != nil {
		x, y := l.X+f.X*l.Width, l.Y+f.Y*l.Height
		gradient = gg.NewRadialGradient(x, y, 0, x, y, f.Radius*math.Hypot(l.Width, l.Height))
	}
	for _, s := range g.Stops {
		c, _ := parseColor(s.Color)
		gradient.AddColorStop(s.Position, c)
	}
	dc.SetFillStyle(gradient)
}
