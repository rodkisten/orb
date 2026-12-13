package script

import (
	"fmt"

	"github.com/rodkisten/orb/apps/media/vinyl"
)

// lowerStack translates local coordinates into scene coordinates in paint order.
func lowerStack(n Node, box layoutBox) ([]vinyl.Layer, error) {
	for _, key := range propertyKeys(n) {
		switch key {
		case "x", "y", "width", "height":
		default:
			return nil, fmt.Errorf("byte %d: unknown stack property %q", n.Offset, key)
		}
	}
	var layers []vinyl.Layer
	for _, child := range n.Children {
		child, err := resolveLengths(child, box.width, box.height, false)
		if err != nil {
			return nil, err
		}
		values := []float64{0, 0, box.width, box.height}
		for i, key := range []string{"x", "y", "width", "height"} {
			v, err := geometry(child, key, values[i])
			if err != nil {
				return nil, err
			}
			values[i] = v
		}
		x, y, w, h := values[0], values[1], values[2], values[3]
		if w <= 0 || h <= 0 || x+w > box.width || y+h > box.height {
			return nil, fmt.Errorf("byte %d: stack child exceeds bounds", child.Offset)
		}
		b := layoutBox{box.x + x, box.y + y, w, h}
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
		layer.X, layer.Y, layer.Width, layer.Height = b.x, b.y, b.width, b.height
		layers = append(layers, layer)
	}
	return layers, nil
}
