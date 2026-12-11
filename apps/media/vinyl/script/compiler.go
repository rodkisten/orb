package script

import (
	"encoding/json"
	"fmt"
	"sort"
	"strconv"

	"github.com/rodkisten/orb/apps/media/vinyl"
)

// Compile lowers primitives and layout containers into the renderer IR.
func Compile(source string) (vinyl.Scene, error) {
	doc, err := Parse(source)
	if err != nil {
		return vinyl.Scene{}, err
	}
	scene := vinyl.Scene{Version: 1, Width: doc.Width, Height: doc.Height}
	for _, key := range propertyKeys(doc.Root) {
		t := doc.Root.Properties[key]
		if key != "background" || t.Kind != "color" {
			return vinyl.Scene{}, fmt.Errorf("byte %d: invalid canvas property %q", t.Offset, key)
		}
		scene.Background = t.Text
	}
	for _, node := range doc.Root.Children {
		node, err := resolveLengths(node, float64(doc.Width), float64(doc.Height), false)
		if err != nil {
			return vinyl.Scene{}, err
		}
		if isContainer(node) {
			layers, err := rootContainer(node, float64(doc.Width), float64(doc.Height))
			if err != nil {
				return vinyl.Scene{}, err
			}
			scene.Layers = append(scene.Layers, layers...)
			continue
		}
		layer, err := compileLayer(node)
		if err != nil {
			return vinyl.Scene{}, err
		}
		scene.Layers = append(scene.Layers, layer)
	}
	if err := scene.Validate(); err != nil {
		return vinyl.Scene{}, err
	}
	return scene, nil
}

func propertyKeys(node Node) []string {
	keys := make([]string, 0, len(node.Properties))
	for key := range node.Properties {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func compileLayer(node Node) (vinyl.Layer, error) {
	layer := vinyl.Layer{Type: node.Kind, Fill: "#000000"}
	switch node.Kind {
	case "rect", "ellipse":
		if node.Argument != "" {
			return layer, fmt.Errorf("byte %d: unexpected argument", node.Offset)
		}
	case "text":
		layer.Text = node.Argument
		layer.FontSize = 24
	default:
		return layer, fmt.Errorf("byte %d: unsupported node %q", node.Offset, node.Kind)
	}
	if len(node.Children) != 0 {
		return layer, fmt.Errorf("byte %d: primitive cannot contain children", node.Offset)
	}
	for _, key := range propertyKeys(node) {
		if err := applyProperty(&layer, key, node.Properties[key]); err != nil {
			return layer, err
		}
	}
	return layer, nil
}

func applyProperty(l *vinyl.Layer, key string, t Token) error {
	invalid := fmt.Errorf("byte %d: invalid property %q for %s", t.Offset, key, l.Type)
	numbers := map[string]*float64{"x": &l.X, "y": &l.Y, "width": &l.Width, "height": &l.Height}
	if l.Type != "text" {
		numbers["strokeWidth"] = &l.StrokeWidth
		numbers["angle"] = &l.Angle
	}
	if l.Type == "rect" {
		numbers["radius"] = &l.Radius
	}
	if l.Type == "text" {
		numbers["size"] = &l.FontSize
		numbers["lineSpacing"] = &l.LineSpacing
	}
	if dst, ok := numbers[key]; ok {
		n, err := strconv.ParseFloat(t.Text, 64)
		if err != nil || t.Kind != "number" {
			return invalid
		}
		*dst = n
		return nil
	}
	switch {
	case key == "shadow" && l.Type != "text" && t.Kind == "string":
		var s vinyl.ShadowSpec
		if err := json.Unmarshal([]byte(t.Text), &s); err != nil {
			return err
		}
		l.Shadow = &s
	case key == "fill" && l.Type != "text" && t.Kind == "gradient":
		var g vinyl.GradientSpec
		if err := json.Unmarshal([]byte(t.Text), &g); err != nil {
			return err
		}
		l.GradientSpec = &g
	case key == "gradient" && l.Type != "text" && t.Kind == "identifier":
		l.Gradient = t.Text
	case key == "fillMiddle" && l.Type != "text" && t.Kind == "color":
		l.FillMiddle = t.Text
	case key == "stroke" && l.Type != "text" && t.Kind == "color":
		l.Stroke = t.Text
	case key == "fill" && l.Type != "text" && t.Kind == "color":
		l.Fill = t.Text
	case key == "color" && l.Type == "text" && t.Kind == "color":
		l.Fill = t.Text
	case key == "fillEnd" && l.Type != "text" && t.Kind == "color":
		l.FillEnd = t.Text
	case key == "font" && l.Type == "text" && t.Kind == "identifier":
		l.Font = t.Text
	case key == "align" && l.Type == "text" && t.Kind == "identifier":
		l.Align = t.Text
	case key == "valign" && l.Type == "text" && t.Kind == "identifier":
		l.Valign = t.Text
	default:
		return invalid
	}
	return nil
}
