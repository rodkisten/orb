// Package orbplugin exports Cobra command metadata as OPP v1.
package orbplugin

import (
	"encoding/json"
	"io"
	"strings"

	"github.com/spf13/cobra"
	"github.com/spf13/pflag"
)

type Object = map[string]any

// Manifest extracts metadata without executing commands or exposing flag defaults.
func Manifest(root *cobra.Command, name, version, entrypoint string) Object {
	return Object{
		"apiVersion": "orb.dev/v1", "kind": "Plugin", "name": name,
		"version": version, "entrypoint": entrypoint, "description": root.Short,
		"compatibility": Object{"protocol": 1, "orb": ">=0.1.0"},
		"commands":      children(root),
		"extensions":    Object{"rootArgumentsDelegated": true},
	}
}

func children(root *cobra.Command) []Object {
	result := []Object{}
	for _, cmd := range root.Commands() {
		if cmd.Name() == "help" || cmd.Name() == "__orb" || cmd.Name() == "completion" {
			continue
		}
		result = append(result, describe(cmd))
	}
	return result
}

func describe(cmd *cobra.Command) Object {
	args := []Object{}
	seen := map[string]bool{}
	for _, flags := range []*pflag.FlagSet{cmd.LocalFlags(), cmd.InheritedFlags()} {
		flags.VisitAll(func(f *pflag.Flag) {
			if seen[f.Name] || f.Name == "help" {
				return
			}
			seen[f.Name] = true
			kind, action := "string", "set"
			switch f.Value.Type() {
			case "bool":
				kind, action = "boolean", "setTrue"
			case "int", "int8", "int16", "int32", "int64", "uint", "uint8", "uint16", "uint32", "uint64":
				kind = "integer"
			case "float32", "float64":
				kind = "number"
			case "count":
				kind, action = "integer", "count"
			case "stringSlice", "stringArray":
				action = "append"
			}
			arg := Object{"name": f.Name, "long": f.Name, "type": kind, "action": action,
				"description": f.Usage, "hidden": f.Hidden, "delegated": true,
				"required": strings.Join(f.Annotations[cobra.BashCompOneRequiredFlag], "") == "true"}
			if f.Shorthand != "" {
				arg["short"] = f.Shorthand
			}
			args = append(args, arg)
		})
	}
	aliases := append([]string{}, cmd.Aliases...)
	return Object{"name": cmd.Name(), "description": cmd.Short, "aliases": aliases,
		"hidden": cmd.Hidden, "deprecated": cmd.Deprecated != "", "delegated": true,
		"args": args, "commands": children(cmd)}
}

// HandleManifest handles only the reserved discovery invocation.
func HandleManifest(root *cobra.Command, args []string, out io.Writer, name, version, entrypoint string) (bool, error) {
	if len(args) != 2 || args[0] != "__orb" || args[1] != "manifest" {
		return false, nil
	}
	return true, json.NewEncoder(out).Encode(Manifest(root, name, version, entrypoint))
}
