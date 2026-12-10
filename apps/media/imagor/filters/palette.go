package filters

import (
 "image"
 "image/color"
 "sort"
)

type bucket struct { r, g, b, n uint64 }

// Palette returns representative colors ordered by pixel frequency.
// Transparent pixels are excluded and sampling is bounded to roughly 4096 pixels.
func Palette(img image.Image, limit int) []color.NRGBA {
 if limit <= 0 { return nil }
 bounds := img.Bounds()
 stepX := max(1, (bounds.Dx()+63)/64)
 stepY := max(1, (bounds.Dy()+63)/64)
 bins := make(map[uint16]bucket)
 for y:=bounds.Min.Y; y<bounds.Max.Y; y+=stepY {
  for x:=bounds.Min.X; x<bounds.Max.X; x+=stepX {
   c := color.NRGBAModel.Convert(img.At(x,y)).(color.NRGBA)
   if c.A < 128 { continue }
   key := uint16(c.R>>4)<<8 | uint16(c.G>>4)<<4 | uint16(c.B>>4)
   v := bins[key]; v.r+=uint64(c.R); v.g+=uint64(c.G); v.b+=uint64(c.B); v.n++; bins[key]=v
  }
 }
 keys:=make([]uint16,0,len(bins))
 for key:=range bins { keys=append(keys,key) }
 sort.Slice(keys,func(i,j int)bool { a,b:=bins[keys[i]],bins[keys[j]]; if a.n==b.n {return keys[i]<keys[j]};return a.n>b.n })
 result:=make([]color.NRGBA,0,min(limit,len(keys)))
 for _,key:=range keys {
  v:=bins[key]; c:=color.NRGBA{uint8(v.r/v.n),uint8(v.g/v.n),uint8(v.b/v.n),255}
  distinct:=true
  for _,p:=range result { dr,dg,db:=int(c.R)-int(p.R),int(c.G)-int(p.G),int(c.B)-int(p.B); if dr*dr+dg*dg+db*db<1600 {distinct=false;break} }
  if distinct {result=append(result,c)}
  if len(result)==limit {break}
 }
 return result
}
