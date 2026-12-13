package vinyl

import "github.com/fogleman/gg"

// paintStroke draws an inset outline using the native vector rasterizer.
func paintStroke(dc *gg.Context, l Layer) {
	c, _ := parseColor(l.Stroke)
	dc.SetColor(c)
	dc.SetLineWidth(l.StrokeWidth)
	inset := l.StrokeWidth / 2
	if l.Type == "ellipse" {
		dc.DrawEllipse(l.X+l.Width/2, l.Y+l.Height/2, l.Width/2-inset, l.Height/2-inset)
	} else {
		dc.DrawRoundedRectangle(l.X+inset, l.Y+inset, l.Width-2*inset, l.Height-2*inset, max(0, l.Radius-inset))
	}
	dc.Stroke()
}
