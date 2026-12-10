package main

import (
	"flag"

	"github.com/cshum/imagor"
	"github.com/cshum/imagor/config/vipsconfig"
	"github.com/cshum/imagor/processor/vipsprocessor"
	"go.uber.org/zap"
)

// withNativeFilter preserves the upstream flag configuration and registers a
// custom filter on the newly configured libvips processor before startup.
func withNativeFilter(name string, filter vipsprocessor.FilterFunc) func(*flag.FlagSet, func() (*zap.Logger, bool)) imagor.Option {
	return func(fs *flag.FlagSet, logger func() (*zap.Logger, bool)) imagor.Option {
		configure := vipsconfig.WithVips(fs, logger)
		return func(app *imagor.Imagor) {
			start := len(app.Processors)
			configure(app)
			for _, processor := range app.Processors[start:] {
				if native, ok := processor.(*vipsprocessor.Processor); ok {
					vipsprocessor.WithFilter(name, filter)(native)
				}
			}
		}
	}
}
