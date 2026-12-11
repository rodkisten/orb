package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"

	"github.com/rodkisten/orb/apps/media/vinyl"
	"github.com/rodkisten/orb/apps/media/vinyl/script"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "preview" {
		if len(os.Args) != 3 {
			log.Fatal("usage: vinyl preview <file>")
		}
		if err := preview(os.Args[2]); err != nil {
			log.Fatal(err)
		}
		return
	}
	input := flag.String("input", "", "scene JSON or VinylScript file")
	output := flag.String("output", "output.png", "PNG output file")
	flag.Parse()
	if err := run(*input, *output); err != nil {
		log.Fatal(err)
	}
}

func run(input, output string) error {
	if input == "" {
		return fmt.Errorf("-input is required")
	}
	data, err := os.Open(input)
	if err != nil {
		return err
	}
	defer data.Close()
	info, err := data.Stat()
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Size() > vinyl.MaxBodyBytes {
		return fmt.Errorf("input must be a bounded regular file")
	}
	var scene vinyl.Scene
	if filepath.Ext(input) == ".vinyl" {
		var source []byte
		source, err = io.ReadAll(io.LimitReader(data, vinyl.MaxBodyBytes+1))
		if err == nil {
			scene, err = script.Compile(string(source))
		}
	} else {
		scene, err = vinyl.Decode(data)
	}
	if err != nil {
		return err
	}
	dst, err := os.Create(output)
	if err != nil {
		return err
	}
	if err := vinyl.EncodePNG(context.Background(), dst, scene); err != nil {
		dst.Close()
		return err
	}
	return dst.Close()
}
