package vinyl

import (
	"context"
	"image"
	"image/png"
	"io"

	"github.com/fogleman/gg"
	"golang.org/x/image/font/gofont/gobold"
	"golang.org/x/image/font/gofont/gobolditalic"
	"golang.org/x/image/font/gofont/goitalic"
	"golang.org/x/image/font/gofont/goregular"
	"golang.org/x/image/font/opentype"
)

// Render returns a raster composition without filesystem or network access.
func Render(ctx context.Context, scene Scene) (image.Image, error) {
	if err := scene.Validate(); err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	dc := gg.NewContext(scene.Width, scene.Height)
	if scene.Background != "" {
		background, _ := parseColor(scene.Background)
		dc.SetColor(background)
		dc.Clear()
	}
	for _, layer := range scene.Layers {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if err := paintLayer(dc, layer); err != nil {
			return nil, err
		}
	}
	return dc.Image(), nil
}

// EncodePNG renders a scene and writes the lossless image to dst.
func EncodePNG(ctx context.Context, dst io.Writer, scene Scene) error {
	img, err := Render(ctx, scene)
	if err != nil {
		return err
	}
	return png.Encode(dst, img)
}

func paintLayer(dc *gg.Context, l Layer) error {
	dc.Push()
	defer dc.Pop()
	fill, _ := parseColor(l.Fill)
	dc.SetColor(fill)
	if l.Type == "text" {
		return paintText(dc, l)
	}
	if l.Shadow != nil {
		paintShadow(dc, l)
	}
	if l.GradientSpec != nil {
		paintGradientSpec(dc, l)
	} else if l.FillEnd != "" {
		end, _ := parseColor(l.FillEnd)
		gradient := shapeGradient(l)
		gradient.AddColorStop(0, fill)
		if l.FillMiddle != "" {
			middle, _ := parseColor(l.FillMiddle)
			gradient.AddColorStop(0.5, middle)
		}
		gradient.AddColorStop(1, end)
		dc.SetFillStyle(gradient)
	}
	if l.Type == "ellipse" {
		dc.DrawEllipse(l.X+l.Width/2, l.Y+l.Height/2, l.Width/2, l.Height/2)
	} else {
		dc.DrawRoundedRectangle(l.X, l.Y, l.Width, l.Height, l.Radius)
	}
	dc.Fill()
	if l.StrokeWidth > 0 {
		paintStroke(dc, l)
	}
	return nil
}

func paintText(dc *gg.Context, l Layer) error {
	data := goregular.TTF
	switch l.Font {
	case "bold":
		data = gobold.TTF
	case "italic":
		data = goitalic.TTF
	case "bold-italic":
		data = gobolditalic.TTF
	}
	parsed, err := opentype.Parse(data)
	if err != nil {
		return err
	}
	face, err := opentype.NewFace(parsed, &opentype.FaceOptions{Size: l.FontSize, DPI: 72})
	if err != nil {
		return err
	}
	defer face.Close()
	dc.SetFontFace(face)
	dc.DrawRectangle(l.X, l.Y, l.Width, l.Height)
	dc.Clip()
	align := gg.AlignLeft
	if l.Align == "center" {
		align = gg.AlignCenter
	} else if l.Align == "right" {
		align = gg.AlignRight
	}
	spacing := l.LineSpacing
	if spacing == 0 {
		spacing = 1.15
	}
	y := l.Y
	if l.Valign == "center" || l.Valign == "bottom" {
		lines := dc.WordWrap(l.Text, l.Width)
		if len(lines) > 0 {
			height := dc.FontHeight() * (1 + float64(len(lines)-1)*spacing)
			free := max(0, l.Height-height)
			if l.Valign == "center" {
				free /= 2
			}
			y += free
		}
	}
	dc.DrawStringWrapped(l.Text, l.X, y, 0, 0, l.Width, spacing, align)
	dc.ResetClip()
	return nil
}
