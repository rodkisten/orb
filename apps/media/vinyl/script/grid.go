package script

import (
	"fmt"
	"math"

	"github.com/SCKelemen/layout"
)

// gridLayout delegates equal fractional tracks to the library.
func gridLayout(box layoutBox, rows, columns, count int, padding, gap float64) ([]layoutBox, error) {
	if rows < 1 || columns < 1 || rows > 128 || columns > 128 || rows*columns > 128 || count > rows*columns {
		return nil, fmt.Errorf("invalid grid capacity")
	}
	if padding < 0 || gap < 0 || 2*padding+float64(columns-1)*gap >= box.width || 2*padding+float64(rows-1)*gap >= box.height {
		return nil, fmt.Errorf("grid spacing exceeds bounds")
	}
	root := layout.GridFractional(rows, columns)
	root.Style.Width = layout.Px(box.width)
	root.Style.Height = layout.Px(box.height)
	root.Style.Padding = layout.Uniform(layout.Px(padding))
	root.Style.GridGap = layout.Px(gap)
	for i := 0; i < count; i++ {
		child := &layout.Node{}
		child.Style.GridRowStart = -1
		child.Style.GridRowEnd = -1
		child.Style.GridColumnStart = -1
		child.Style.GridColumnEnd = -1
		root.Children = append(root.Children, child)
	}
	layout.LayoutSimple(root, layout.Tight(box.width, box.height))
	result := make([]layoutBox, 0, count)
	for _, child := range root.Children {
		r := child.Rect
		if math.IsNaN(r.X+r.Y+r.Width+r.Height) || r.Width <= 0 || r.Height <= 0 || r.X < padding-0.001 || r.Y < padding-0.001 || r.X+r.Width > box.width-padding+0.001 || r.Y+r.Height > box.height-padding+0.001 {
			return nil, fmt.Errorf("grid child exceeds bounds")
		}
		result = append(result, layoutBox{box.x + r.X, box.y + r.Y, r.Width, r.Height})
	}
	return result, nil
}
