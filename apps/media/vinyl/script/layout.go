package script

import (
	"fmt"
	"math"
)

// layoutBox describes the available pixel rectangle.
type layoutBox struct {
	x, y, width, height float64
}

// linearLayout positions fixed-size children along a single axis.
func linearLayout(box layoutBox, sizes [][2]float64, vertical bool, padding, gap float64, align, justify string) ([]layoutBox, error) {
	if padding < 0 || gap < 0 || math.IsNaN(padding) || math.IsNaN(gap) {
		return nil, fmt.Errorf("invalid layout spacing")
	}
	main, cross := box.width-2*padding, box.height-2*padding
	if vertical {
		main, cross = cross, main
	}
	if main < 0 || cross < 0 {
		return nil, fmt.Errorf("padding exceeds layout bounds")
	}
	used := gap * float64(max(0, len(sizes)-1))
	for _, size := range sizes {
		m, c := size[0], size[1]
		if vertical {
			m, c = c, m
		}
		if m <= 0 || c <= 0 || c > cross || math.IsNaN(m) || math.IsNaN(c) {
			return nil, fmt.Errorf("child exceeds layout bounds")
		}
		used += m
	}
	if used > main {
		return nil, fmt.Errorf("children exceed layout bounds")
	}
	cursor, err := layoutOffset(justify, main-used)
	if err != nil {
		return nil, err
	}
	result := make([]layoutBox, 0, len(sizes))
	for _, size := range sizes {
		m, c := size[0], size[1]
		if vertical {
			m, c = c, m
		}
		offset, err := layoutOffset(align, cross-c)
		if err != nil {
			return nil, err
		}
		x, y := cursor, offset
		if vertical {
			x, y = offset, cursor
		}
		result = append(result, layoutBox{box.x + padding + x, box.y + padding + y, size[0], size[1]})
		cursor += m + gap
	}
	return result, nil
}

func layoutOffset(alignment string, free float64) (float64, error) {
	switch alignment {
	case "", "start":
		return 0, nil
	case "center":
		return free / 2, nil
	case "end":
		return free, nil
	default:
		return 0, fmt.Errorf("unsupported layout alignment %q", alignment)
	}
}
