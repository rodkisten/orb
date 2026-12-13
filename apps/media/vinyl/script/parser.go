package script

import (
	"fmt"
	"strconv"
)

// Node represents a declarative block and its source properties.
type Node struct {
	Kind       string
	Argument   string
	Offset     int
	Properties map[string]Token
	Children   []Node
}

// Document is the parsed canvas and its contents.
type Document struct {
	Width  int
	Height int
	Root   Node
}

type parser struct {
	tokens []Token
	pos    int
	nodes  int
}

// Parse converts source into a bounded syntax tree.
func Parse(source string) (Document, error) {
	tokens, err := Lex(source)
	if err != nil {
		return Document{}, err
	}
	p := parser{tokens: tokens}
	if _, err := p.take("identifier", "canvas"); err != nil {
		return Document{}, err
	}
	w, err := p.dimension()
	if err != nil {
		return Document{}, err
	}
	if _, err := p.take("identifier", "x"); err != nil {
		return Document{}, err
	}
	h, err := p.dimension()
	if err != nil {
		return Document{}, err
	}
	root, err := p.block(Token{Kind: "identifier", Text: "canvas"}, "", 0)
	if err != nil {
		return Document{}, err
	}
	if _, err := p.take("EOF", ""); err != nil {
		return Document{}, err
	}
	return Document{Width: w, Height: h, Root: root}, nil
}

func (p *parser) peek() Token { return p.tokens[p.pos] }

func (p *parser) take(kind, value string) (Token, error) {
	t := p.peek()
	if t.Kind != kind || (value != "" && t.Text != value) {
		return Token{}, fmt.Errorf("byte %d: expected %s %s, got %q", t.Offset, kind, value, t.Text)
	}
	if t.Kind != "EOF" {
		p.pos++
	}
	return t, nil
}

func (p *parser) dimension() (int, error) {
	t, err := p.take("number", "")
	if err != nil {
		return 0, err
	}
	n, err := strconv.Atoi(t.Text)
	if err != nil || n < 1 || n > 4096 {
		return 0, fmt.Errorf("byte %d: invalid canvas dimension", t.Offset)
	}
	return n, nil
}

func (p *parser) block(name Token, argument string, depth int) (Node, error) {
	p.nodes++
	if depth > 16 || p.nodes > 129 {
		return Node{}, fmt.Errorf("byte %d: block budget exceeded", name.Offset)
	}
	n := Node{Kind: name.Text, Argument: argument, Offset: name.Offset, Properties: make(map[string]Token)}
	if _, err := p.take("{", ""); err != nil {
		return Node{}, err
	}
	for p.peek().Kind != "}" {
		key, err := p.take("identifier", "")
		if err != nil {
			return Node{}, err
		}
		if p.peek().Kind == ":" {
			if err := p.property(&n, key); err != nil {
				return Node{}, err
			}
			continue
		}
		arg := ""
		if p.peek().Kind == "string" {
			arg = p.peek().Text
			p.pos++
		}
		child, err := p.block(key, arg, depth+1)
		if err != nil {
			return Node{}, err
		}
		n.Children = append(n.Children, child)
	}
	p.pos++
	return n, nil
}

func (p *parser) property(n *Node, key Token) error {
	p.pos++
	value := p.peek()
	if key.Text == "shadow" && value.Kind == "identifier" && value.Text == "shadow" {
		return p.shadowProperty(n, key)
	}
	if key.Text == "fill" && value.Kind == "identifier" && (value.Text == "gradient" || value.Text == "radial") {
		return p.gradientProperty(n, key)
	}
	switch value.Kind {
	case "number", "length", "string", "identifier", "color":
	default:
		return fmt.Errorf("byte %d: expected property value", value.Offset)
	}
	if _, exists := n.Properties[key.Text]; exists {
		return fmt.Errorf("byte %d: duplicate property %q", key.Offset, key.Text)
	}
	n.Properties[key.Text] = value
	p.pos++
	if p.peek().Kind == ";" {
		p.pos++
	}
	return nil
}
