package main

import (
	"log"
	"net/http"
	"os"
	"time"

	"github.com/rodkisten/orb/apps/media/vinyl"
)

func main() {
	handler, err := vinyl.NewHandler(os.Getenv("VINYL_TOKEN"))
	if err != nil {
		log.Fatal(err)
	}
	addr := os.Getenv("VINYL_ADDR")
	if addr == "" {
		addr = "127.0.0.1:8010"
	}
	server := &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       30 * time.Second,
		MaxHeaderBytes:    8 << 10,
	}
	log.Printf("Vinyl listening on %s", addr)
	log.Fatal(server.ListenAndServe())
}
