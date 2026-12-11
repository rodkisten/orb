package script

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/rodkisten/orb/apps/media/vinyl"
)

func (p *parser) gradientProperty(n *Node, key Token) error {
	mode := p.peek().Text
	p.pos++
	if _, err := p.take("(", ""); err != nil {
		return err
	}
	g := vinyl.GradientSpec{Mode: "radial"}
	if mode == "gradient" {
		g.Mode = "linear"
		a, err := p.take("angle", "")
		if err != nil {
			return err
		}
		g.Angle, err = strconv.ParseFloat(strings.TrimSuffix(a.Text, "deg"), 64)
		if err != nil {
			return err
		}
		if _, err := p.take(",", ""); err != nil {
			return err
		}
	}
	explicit := false
	implicit := false
	for {
		c, err := p.take("color", "")
		if err != nil {
			return err
		}
		s := vinyl.ColorStop{Color: c.Text}
		if p.peek().Kind == "length" {
			t := p.peek()
			p.pos++
			if !strings.HasSuffix(t.Text, "%") {
				return fmt.Errorf("byte %d: expected stop percentage", t.Offset)
			}
			v, err := strconv.ParseFloat(strings.TrimSuffix(t.Text, "%"), 64)
			if err != nil {
				return err
			}
			s.Position = v / 100
			explicit = true
		} else {
			implicit = true
		}
		g.Stops = append(g.Stops, s)
		if len(g.Stops) > 16 {
			return fmt.Errorf("too many gradient stops")
		}
		if p.peek().Kind == ")" {
			p.pos++
			break
		}
		if _, err := p.take(",", ""); err != nil {
			return err
		}
	}
	if len(g.Stops) < 2 || (explicit && implicit) {
		return fmt.Errorf("gradient requires at least two stops and consistent positions")
	}
	if implicit {
		for i := range g.Stops {
			g.Stops[i].Position = float64(i) / float64(len(g.Stops)-1)
		}
	}
	if _, ok := n.Properties[key.Text]; ok {
		return fmt.Errorf("duplicate fill")
	}
	data, err := json.Marshal(g)
	if err != nil {
		return err
	}
	n.Properties[key.Text] = Token{Kind: "gradient", Text: string(data), Offset: key.Offset}
	if p.peek().Kind == ";" {
		p.pos++
	}
	return nil
}
