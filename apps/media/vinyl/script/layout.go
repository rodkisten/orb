package script

import (
	"fmt"
	"math"

	"github.com/SCKelemen/layout"
)

// layoutBox describes the available pixel rectangle.
type layoutBox struct {
	x, y, width, height float64
}

// linearLayout delegates positioning to the external flexbox engine.
func linearLayout(box layoutBox, sizes [][2]float64, vertical bool, padding, gap float64, align, justify string) ([]layoutBox, error) {
	alignments := map[string]layout.AlignItems{
		"": layout.AlignItemsFlexStart, "start": layout.AlignItemsFlexStart,
		"center": layout.AlignItemsCenter, "end": layout.AlignItemsFlexEnd,
	}
	justifications := map[string]layout.JustifyContent{
		"": layout.JustifyContentFlexStart, "start": layout.JustifyContentFlexStart,
		"center": layout.JustifyContentCenter, "end": layout.JustifyContentFlexEnd,
		"space-between": layout.JustifyContentSpaceBetween,
	}
	a, ok := alignments[align]
	if !ok {
		return nil, fmt.Errorf("unsupported alignment %q", align)
	}
	j, ok := justifications[justify]
	if !ok {
		return nil, fmt.Errorf("unsupported justification %q", justify)
	}
	if padding < 0 || gap < 0 || 2*padding > min(box.width, box.height) {
		return nil, fmt.Errorf("invalid layout spacing")
	}
	root := &layout.Node{Style: layout.Style{
		Display: layout.DisplayFlex, Width: layout.Px(box.width), Height: layout.Px(box.height),
		FlexDirection: layout.FlexDirectionRow, AlignItems: a, JustifyContent: j,
		Padding: layout.Uniform(layout.Px(padding)), FlexGap: layout.Px(gap),
	}}
	if vertical {
		root.Style.FlexDirection = layout.FlexDirectionColumn
	}
	for _, size := range sizes {
		if size[0] <= 0 || size[1] <= 0 || math.IsNaN(size[0]) || math.IsNaN(size[1]) {
			return nil, fmt.Errorf("invalid child dimensions")
		}
		child := layout.Fixed(size[0], size[1])
		child.Style.FlexShrink = 0
		root.Children = append(root.Children, child)
	}
	layout.LayoutSimple(root, layout.Tight(box.width, box.height))
	result := make([]layoutBox, 0, len(sizes))
	const epsilon = 0.0001
	for i, child := range root.Children {
		r := child.Rect
		if math.IsNaN(r.X+r.Y+r.Width+r.Height) || math.Abs(r.Width-sizes[i][0]) > epsilon || math.Abs(r.Height-sizes[i][1]) > epsilon ||
			r.X < padding-epsilon || r.Y < padding-epsilon || r.X+r.Width > box.width-padding+epsilon || r.Y+r.Height > box.height-padding+epsilon {
			return nil, fmt.Errorf("child exceeds layout bounds")
		}
		result = append(result, layoutBox{box.x + r.X, box.y + r.Y, r.Width, r.Height})
	}
	return result, nil
}
