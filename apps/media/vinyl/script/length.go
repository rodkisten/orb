package script

import (
	"fmt"
	"math"
	"strconv"
	"strings"

	"github.com/SCKelemen/units"
	"github.com/rodkisten/orb/apps/media/vinyl"
)

// resolveLengths normalizes DSL length tokens at the containing-box boundary.
// Layout and scene validation continue to operate on pixel geometry.
func resolveLengths(n Node, width, height float64, gridChild bool) (Node, error) {
	props := make(map[string]Token, len(n.Properties))
	for _, key := range propertyKeys(n) {
		t := n.Properties[key]
		if t.Kind == "length" {
			value, err := resolveLength(t, key, width, height, gridChild)
			if err != nil {
				return Node{}, err
			}
			t.Kind = "number"
			t.Text = strconv.FormatFloat(value, 'f', -1, 64)
		}
		props[key] = t
	}
	n.Properties = props
	return n, nil
}

func resolveLength(t Token, key string, width, height float64, gridChild bool) (float64, error) {
	invalid := fmt.Errorf("byte %d: invalid length %q for %s", t.Offset, t.Text, key)
	switch key {
	case "x", "y", "width", "height", "padding", "gap", "radius", "size", "strokeWidth":
	default:
		return 0, invalid
	}
	if strings.HasSuffix(t.Text, "px") {
		v, err := strconv.ParseFloat(strings.TrimSuffix(t.Text, "px"), 64)
		if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || math.Abs(v) > vinyl.MaxDimension {
			return 0, invalid
		}
		return units.Px(v).Value, nil
	}
	v, err := strconv.ParseFloat(strings.TrimSuffix(t.Text, "%"), 64)
	if err != nil || math.IsNaN(v) || math.IsInf(v, 0) || v < 0 || v > 100 || gridChild {
		return 0, invalid
	}
	var length units.Length
	switch key {
	case "x", "width":
		length = units.Cqw(v)
	case "y", "height":
		length = units.Cqh(v)
	default:
		return 0, invalid
	}
	if width <= 0 || height <= 0 {
		return 0, invalid
	}
	resolved, err := length.Resolve(&units.Context{ContainerWidth: width, ContainerHeight: height})
	if err != nil || math.IsNaN(resolved.Value) || math.IsInf(resolved.Value, 0) || resolved.Value < 0 || resolved.Value > vinyl.MaxDimension {
		return 0, invalid
	}
	return resolved.Value, nil
}
