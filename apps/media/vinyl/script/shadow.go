package script

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/rodkisten/orb/apps/media/vinyl"
)

func (p *parser) shadowProperty(n *Node, key Token) error {
	if _, exists := n.Properties[key.Text]; exists {
		return fmt.Errorf("duplicate shadow")
	}
	p.pos++
	if _, err := p.take("(", ""); err != nil {
		return err
	}
	var s vinyl.ShadowSpec
	for _, dst := range []*float64{&s.X, &s.Y, &s.Blur} {
		t := p.peek()
		if t.Kind != "number" && (t.Kind != "length" || !strings.HasSuffix(t.Text, "px")) {
			return fmt.Errorf("byte %d: expected pixel length", t.Offset)
		}
		p.pos++
		v, err := strconv.ParseFloat(strings.TrimSuffix(t.Text, "px"), 64)
		if err != nil {
			return err
		}
		*dst = v
		if _, err := p.take(",", ""); err != nil {
			return err
		}
	}
	c, err := p.take("color", "")
	if err != nil {
		return err
	}
	s.Color = c.Text
	if _, err := p.take(")", ""); err != nil {
		return err
	}
	data, err := json.Marshal(s)
	if err != nil {
		return err
	}
	n.Properties[key.Text] = Token{Kind: "string", Text: string(data), Offset: key.Offset}
	if p.peek().Kind == ";" {
		p.pos++
	}
	return nil
}
