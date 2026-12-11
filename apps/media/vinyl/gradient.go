package vinyl

import (
	"fmt"
	"math"

	"github.com/fogleman/gg"
)

func (l Layer) validateGradient() error {
	if l.Gradient == "" && l.Angle == 0 && l.FillMiddle == "" {
		return nil
	}
	if l.Type == "text" || l.FillEnd == "" || math.IsNaN(l.Angle) || math.IsInf(l.Angle, 0) || l.Angle < 0 || l.Angle > 360 {
		return fmt.Errorf("invalid gradient")
	}
	switch l.Gradient {
	case "", "linear":
	case "radial":
		if l.Angle != 0 {
			return fmt.Errorf("radial gradient cannot have an angle")
		}
	default:
		return fmt.Errorf("unsupported gradient")
	}
	if l.FillMiddle != "" {
		_, err := parseColor(l.FillMiddle)
		return err
	}
	return nil
}

// shapeGradient delegates color interpolation to gg.
func shapeGradient(l Layer) gg.Gradient {
	cx, cy := l.X+l.Width/2, l.Y+l.Height/2
	switch l.Gradient {
	case "radial":
		return gg.NewRadialGradient(cx, cy, 0, cx, cy, math.Hypot(l.Width, l.Height)/2)
	case "linear":
		a := l.Angle * math.Pi / 180
		dx, dy := math.Sin(a), -math.Cos(a)
		extent := (math.Abs(dx)*l.Width + math.Abs(dy)*l.Height) / 2
		return gg.NewLinearGradient(cx-dx*extent, cy-dy*extent, cx+dx*extent, cy+dy*extent)
	default:
		return gg.NewLinearGradient(l.X, l.Y, l.X+l.Width, l.Y+l.Height)
	}
}
