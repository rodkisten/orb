package vinyl

import (
	"context"
	"image"
	"image/png"
	"io"

	"github.com/fogleman/gg"
	"golang.org/x/image/font/gofont/gobold"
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
	if l.FillEnd != "" {
		end, _ := parseColor(l.FillEnd)
		gradient := gg.NewLinearGradient(l.X, l.Y, l.X+l.Width, l.Y+l.Height)
		gradient.AddColorStop(0, fill)
		gradient.AddColorStop(1, end)
		dc.SetFillStyle(gradient)
	}
	if l.Type == "ellipse" {
		dc.DrawEllipse(l.X+l.Width/2, l.Y+l.Height/2, l.Width/2, l.Height/2)
	} else {
		dc.DrawRoundedRectangle(l.X, l.Y, l.Width, l.Height, l.Radius)
	}
	dc.Fill()
	return nil
}

func paintText(dc *gg.Context, l Layer) error {
	data := goregular.TTF
	if l.Font == "bold" {
		data = gobold.TTF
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
	dc.DrawStringWrapped(l.Text, l.X, l.Y, 0, 0, l.Width, 1.15, align)
	dc.ResetClip()
	return nil
}
