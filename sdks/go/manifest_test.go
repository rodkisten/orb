package orbplugin

import (
	"bytes"
	"github.com/spf13/cobra"
	"testing"
)

func TestManifest(t *testing.T) {
	root := &cobra.Command{Use: "rodlog"}
	parse := &cobra.Command{Use: "parse FILE", Short: "Parse logs"}
	parse.Flags().StringP("format", "f", "", "Output format")
	root.AddCommand(parse)
	commands := Manifest(root, "rodlog", "1.0.0", "bin/rodlog")["commands"].([]Object)
	if len(commands) != 1 || commands[0]["name"] != "parse" {
		t.Fatal(commands)
	}
	args := commands[0]["args"].([]Object)
	if len(args) != 1 || args[0]["long"] != "format" || args[0]["short"] != "f" {
		t.Fatal(args)
	}
	var out bytes.Buffer
	handled, err := HandleManifest(root, []string{"__orb", "manifest"}, &out, "rodlog", "1.0.0", "bin/rodlog")
	if !handled || err != nil || out.Len() == 0 {
		t.Fatal(handled, err)
	}
}
