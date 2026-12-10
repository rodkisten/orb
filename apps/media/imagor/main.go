package main

import (
	"os"

	"github.com/cshum/imagor/config"
)

func main() {
	server := config.CreateServer(os.Args[1:], withNativeFilter("ambient", ambientFilter))
	if server != nil {
		server.Run()
	}
}
