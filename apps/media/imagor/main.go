package main

import (
	"os"

	"github.com/cshum/imagor/config"
)

func main() {
	initTelemetry()
	defer reportPanic()
	server := config.CreateServer(os.Args[1:], withNativeFilter("ambient", ambientFilter), withNativeFilter("palette", paletteFilter))
	if server != nil {
		server.Run()
	}
}
