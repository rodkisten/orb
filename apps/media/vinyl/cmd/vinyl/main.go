package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"

	"github.com/rodkisten/orb/apps/media/vinyl"
)

func main() {
	input := flag.String("input", "", "scene JSON file")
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
	scene, err := vinyl.Decode(data)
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
