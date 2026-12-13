// Package script compiles VinylScript into declarative scenes.
package script

import (
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"
)

// Token carries a lexical value and its byte offset.
type Token struct {
	Kind   string
	Text   string
	Offset int
}

const maxSource = 128 << 10
const maxTokens = 8192

// Lex scans bounded UTF-8 source without executing any expressions.
func Lex(source string) ([]Token, error) {
	if len(source) > maxSource || !utf8.ValidString(source) {
		return nil, fmt.Errorf("invalid source encoding or size")
	}
	var tokens []Token
	for i := 0; i < len(source); {
		start := i
		c := source[i]
		if strings.ContainsRune(" \t\r\n", rune(c)) {
			i++
			continue
		}
		kind := ""
		value := ""
		switch {
		case strings.ContainsRune("{}:;,()", rune(c)):
			kind = string(c)
			i++
		case c == '"':
			kind = "string"
			i++
			for i < len(source) && source[i] != '"' {
				if source[i] == '\\' {
					i++
				}
				i++
			}
			if i >= len(source) {
				return nil, fmt.Errorf("byte %d: unterminated string", start)
			}
			i++
			if err := json.Unmarshal([]byte(source[start:i]), &value); err != nil {
				return nil, fmt.Errorf("byte %d: invalid string: %w", start, err)
			}
		case c == '#':
			kind = "color"
			i++
			for i < len(source) && strings.ContainsRune("0123456789abcdefABCDEF", rune(source[i])) {
				i++
			}
		case digit(c) || c == '-':
			kind = "number"
			i++
			for i < len(source) && (digit(source[i]) || source[i] == '.') {
				i++
			}
			if i < len(source) && source[i] == '%' {
				kind = "length"
				i++
			} else if strings.HasPrefix(source[i:], "deg") {
				kind = "angle"
				i += 3
			} else if strings.HasPrefix(source[i:], "px") {
				kind = "length"
				i += 2
			}
		case letter(c):
			kind = "identifier"
			i++
			if c != 'x' || i == len(source) || !digit(source[i]) {
				for i < len(source) && (letter(source[i]) || digit(source[i]) || source[i] == '-') {
					i++
				}
			}
		default:
			return nil, fmt.Errorf("byte %d: unexpected character", start)
		}
		if kind != "string" {
			value = source[start:i]
		}
		tokens = append(tokens, Token{Kind: kind, Text: value, Offset: start})
		if len(tokens) >= maxTokens {
			return nil, fmt.Errorf("token budget exceeded")
		}
	}
	return append(tokens, Token{Kind: "EOF", Offset: len(source)}), nil
}

func digit(c byte) bool { return c >= '0' && c <= '9' }
func letter(c byte) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c == '_'
}
