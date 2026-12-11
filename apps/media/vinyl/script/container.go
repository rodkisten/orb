package script

import (
	"fmt"
	"strconv"

	"github.com/rodkisten/orb/apps/media/vinyl"
)

func isContainer(n Node) bool {
	return n.Kind == "row" || n.Kind == "column" || n.Kind == "grid" || n.Kind == "stack"
}

func geometry(n Node, key string, fallback float64) (float64, error) {
	t, ok := n.Properties[key]
	if !ok {
		return fallback, nil
	}
	v, err := strconv.ParseFloat(t.Text, 64)
	if err != nil || t.Kind != "number" || v < 0 || v > vinyl.MaxDimension {
		return 0, fmt.Errorf("byte %d: invalid %s", t.Offset, key)
	}
	return v, nil
}

func lowerContainer(n Node, box layoutBox) ([]vinyl.Layer, error) {
	if n.Argument != "" || len(n.Children) == 0 {
		return nil, fmt.Errorf("byte %d: container requires children and no argument", n.Offset)
	}
	if n.Kind == "stack" {
		return lowerStack(n, box)
	}
	var padding, gap float64
	rows, columns := 1, 1
	var align, justify string
	for _, key := range propertyKeys(n) {
		t := n.Properties[key]
		switch key {
		case "x", "y", "width", "height":
			if _, err := geometry(n, key, 0); err != nil {
				return nil, err
			}
		case "padding", "gap":
			v, err := geometry(n, key, 0)
			if err != nil {
				return nil, err
			}
			if key == "padding" {
				padding = v
			} else {
				gap = v
			}
		case "rows", "columns":
			v, err := geometry(n, key, 0)
			if n.Kind != "grid" || err != nil || v < 1 || v > 128 || v != float64(int(v)) {
				return nil, fmt.Errorf("byte %d: invalid grid track count", t.Offset)
			}
			if key == "rows" {
				rows = int(v)
			} else {
				columns = int(v)
			}
		case "align", "justify":
			if n.Kind == "grid" {
				return nil, fmt.Errorf("byte %d: grid alignment is not supported yet", t.Offset)
			}
			if t.Kind != "identifier" {
				return nil, fmt.Errorf("byte %d: expected alignment", t.Offset)
			}
			if key == "align" {
				align = t.Text
			} else {
				justify = t.Text
			}
		default:
			return nil, fmt.Errorf("byte %d: unknown container property %q", t.Offset, key)
		}
	}
	sizes := make([][2]float64, 0, len(n.Children))
	factors := make([][2]float64, 0, len(n.Children))
	children := make([]Node, 0, len(n.Children))
	for _, child := range n.Children {
		child, err := resolveLengths(child, box.width-2*padding, box.height-2*padding, n.Kind == "grid")
		if err != nil {
			return nil, err
		}
		children = append(children, child)
		for _, key := range []string{"x", "y"} {
			if _, ok := child.Properties[key]; ok {
				return nil, fmt.Errorf("byte %d: layout child cannot set %s", child.Offset, key)
			}
		}
		w, err := geometry(child, "width", 0)
		if err != nil {
			return nil, err
		}
		h, err := geometry(child, "height", 0)
		if err != nil {
			return nil, err
		}
		sizes = append(sizes, [2]float64{w, h})
		var factor [2]float64
		for i, key := range []string{"grow", "shrink"} {
			v, err := geometry(child, key, 0)
			if err != nil || (n.Kind == "grid" && v != 0) {
				return nil, fmt.Errorf("byte %d: invalid flex factor %s", child.Offset, key)
			}
			factor[i] = v
		}
		factors = append(factors, factor)
	}
	var boxes []layoutBox
	var err error
	if n.Kind == "grid" {
		boxes, err = gridLayout(box, rows, columns, len(n.Children), padding, gap)
	} else {
		boxes, err = linearLayout(box, sizes, n.Kind == "column", padding, gap, align, justify, factors)
	}
	if err != nil {
		return nil, fmt.Errorf("byte %d: %w", n.Offset, err)
	}
	if len(boxes) != len(n.Children) {
		return nil, fmt.Errorf("byte %d: layout returned unexpected child count", n.Offset)
	}
	var layers []vinyl.Layer
	for i, child := range children {
		b := boxes[i]
		props := make(map[string]Token, len(child.Properties))
		for key, value := range child.Properties {
			if key != "grow" && key != "shrink" {
				props[key] = value
			}
		}
		child.Properties = props
		if isContainer(child) {
			nested, err := lowerContainer(child, b)
			if err != nil {
				return nil, err
			}
			layers = append(layers, nested...)
			continue
		}
		layer, err := compileLayer(child)
		if err != nil {
			return nil, err
		}
		layer.X, layer.Y = b.x, b.y
		layer.Width, layer.Height = b.width, b.height
		layers = append(layers, layer)
	}
	return layers, nil
}

func rootContainer(n Node, width, height float64) ([]vinyl.Layer, error) {
	values := []float64{0, 0, width, height}
	for i, key := range []string{"x", "y", "width", "height"} {
		v, err := geometry(n, key, values[i])
		if err != nil {
			return nil, err
		}
		values[i] = v
	}
	if values[2] <= 0 || values[3] <= 0 || values[0]+values[2] > width || values[1]+values[3] > height {
		return nil, fmt.Errorf("byte %d: container exceeds canvas", n.Offset)
	}
	return lowerContainer(n, layoutBox{values[0], values[1], values[2], values[3]})
}
