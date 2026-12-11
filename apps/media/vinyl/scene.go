// Package vinyl renders bounded, declarative image compositions.
package vinyl

import (
	"fmt"
	"image/color"
	"math"
	"strconv"
	"strings"
	"unicode/utf8"
)

const (
	MaxDimension = 4096
	MaxPixels    = 8_000_000
	MaxLayers    = 128
	MaxBodyBytes = 128 << 10
)

// Scene is the versioned rendering contract. Layers paint from back to front.
type Scene struct {
	Version    int     `json:"version"`
	Width      int     `json:"width"`
	Height     int     `json:"height"`
	Background string  `json:"background,omitempty"`
	Layers     []Layer `json:"layers"`
}

// Layer describes a bounded shape or text box in pixel coordinates.
type Layer struct {
	Type         string        `json:"type"`
	X            float64       `json:"x"`
	Y            float64       `json:"y"`
	Width        float64       `json:"width"`
	Height       float64       `json:"height"`
	Fill         string        `json:"fill"`
	FillEnd      string        `json:"fillEnd,omitempty"`
	GradientSpec *GradientSpec `json:"gradientSpec,omitempty"`
	Shadow       *ShadowSpec   `json:"shadow,omitempty"`
	Gradient     string        `json:"gradient,omitempty"`
	Angle        float64       `json:"angle,omitempty"`
	FillMiddle   string        `json:"fillMiddle,omitempty"`
	Stroke       string        `json:"stroke,omitempty"`
	StrokeWidth  float64       `json:"strokeWidth,omitempty"`
	Radius       float64       `json:"radius,omitempty"`
	Text         string        `json:"text,omitempty"`
	FontSize     float64       `json:"fontSize,omitempty"`
	Font         string        `json:"font,omitempty"`
	Align        string        `json:"align,omitempty"`
	Valign       string        `json:"valign,omitempty"`
	LineSpacing  float64       `json:"lineSpacing,omitempty"`
}

// Validate rejects unbounded or unsupported compositions before allocation.
func (s Scene) Validate() error {
	if s.Version != 1 {
		return fmt.Errorf("unsupported scene version")
	}
	if s.Width < 1 || s.Height < 1 || s.Width > MaxDimension || s.Height > MaxDimension || s.Width*s.Height > MaxPixels {
		return fmt.Errorf("canvas dimensions exceed limits")
	}
	if len(s.Layers) > MaxLayers {
		return fmt.Errorf("too many layers")
	}
	if s.Background != "" {
		if _, err := parseColor(s.Background); err != nil {
			return fmt.Errorf("background: %w", err)
		}
	}
	var paintedPixels float64
	var textBytes int
	for i, layer := range s.Layers {
		if err := layer.validate(); err != nil {
			return fmt.Errorf("layer %d: %w", i, err)
		}
		width := math.Max(0, math.Min(float64(s.Width), layer.X+layer.Width)-math.Max(0, layer.X))
		height := math.Max(0, math.Min(float64(s.Height), layer.Y+layer.Height)-math.Max(0, layer.Y))
		paintedPixels += width * height
		textBytes += len(layer.Text)
		if paintedPixels > 64_000_000 || textBytes > 16_384 {
			return fmt.Errorf("scene exceeds painting budget")
		}
	}
	return nil
}

func (l Layer) validate() error {
	for _, value := range []float64{l.X, l.Y, l.Width, l.Height, l.Radius, l.FontSize, l.StrokeWidth} {
		if math.IsNaN(value) || math.IsInf(value, 0) || math.Abs(value) > MaxDimension {
			return fmt.Errorf("invalid geometry")
		}
	}
	if l.Width <= 0 || l.Height <= 0 || l.Radius < 0 || l.Radius > math.Min(l.Width, l.Height)/2 {
		return fmt.Errorf("invalid bounds")
	}
	if _, err := parseColor(l.Fill); err != nil {
		return err
	}
	if l.FillEnd != "" {
		if _, err := parseColor(l.FillEnd); err != nil {
			return err
		}
	}
	if err := l.validateShadow(); err != nil {
		return err
	}
	if err := l.validateGradientSpec(); err != nil {
		return err
	}
	if err := l.validateGradient(); err != nil {
		return err
	}
	if l.Stroke != "" || l.StrokeWidth != 0 {
		if l.Type == "text" || l.StrokeWidth <= 0 || l.StrokeWidth > math.Min(l.Width, l.Height)/2 {
			return fmt.Errorf("invalid stroke width or type")
		}
		if _, err := parseColor(l.Stroke); err != nil {
			return err
		}
	}
	switch l.Type {
	case "rect", "ellipse":
		return nil
	case "text":
		return l.validateText()
	default:
		return fmt.Errorf("unsupported layer type")
	}
}

func (l Layer) validateText() error {
	if !utf8.ValidString(l.Text) || len(l.Text) > 4096 || strings.Count(l.Text, "\n") > 64 {
		return fmt.Errorf("invalid text length")
	}
	if l.FontSize < 8 || l.FontSize > 256 || l.FillEnd != "" {
		return fmt.Errorf("invalid text style")
	}
	if l.Font != "" && l.Font != "regular" && l.Font != "bold" && l.Font != "italic" && l.Font != "bold-italic" {
		return fmt.Errorf("unsupported font")
	}
	if l.Align != "" && l.Align != "left" && l.Align != "center" && l.Align != "right" {
		return fmt.Errorf("unsupported alignment")
	}
	if l.Valign != "" && l.Valign != "top" && l.Valign != "center" && l.Valign != "bottom" {
		return fmt.Errorf("unsupported vertical alignment")
	}
	if math.IsNaN(l.LineSpacing) || math.IsInf(l.LineSpacing, 0) || (l.LineSpacing != 0 && (l.LineSpacing < 0.8 || l.LineSpacing > 3)) {
		return fmt.Errorf("invalid line spacing")
	}
	return nil
}

func parseColor(value string) (color.NRGBA, error) {
	if len(value) != 7 && len(value) != 9 || !strings.HasPrefix(value, "#") {
		return color.NRGBA{}, fmt.Errorf("color must be #RRGGBB or #RRGGBBAA")
	}
	n, err := strconv.ParseUint(value[1:], 16, 32)
	if err != nil {
		return color.NRGBA{}, fmt.Errorf("invalid color")
	}
	if len(value) == 7 {
		n = n<<8 | 255
	}
	return color.NRGBA{R: uint8(n >> 24), G: uint8(n >> 16), B: uint8(n >> 8), A: uint8(n)}, nil
}
