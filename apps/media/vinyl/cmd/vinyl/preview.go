package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
)

// preview renders a temporary PNG and delegates terminal output to Chafa.
func preview(input string) error {
	chafa, err := exec.LookPath("chafa")
	if err != nil {
		return fmt.Errorf("preview requires chafa: %w", err)
	}
	dir, err := os.MkdirTemp("", "vinyl-preview-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir)
	output := filepath.Join(dir, "preview.png")
	if err := run(input, output); err != nil {
		return err
	}
	cmd := exec.Command(chafa, "--format", "symbols", "--colors", "full", output)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	return cmd.Run()
}
