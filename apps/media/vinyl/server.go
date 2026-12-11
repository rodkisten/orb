package vinyl

import (
	"bytes"
	"crypto/sha256"
	"crypto/subtle"
	"fmt"
	"net/http"
	"strings"
)

// NewHandler creates a private, bounded rendering endpoint.
func NewHandler(token string) (http.Handler, error) {
	if len(token) < 32 || len(token) > 256 {
		return nil, fmt.Errorf("VINYL_TOKEN must contain 32 to 256 characters")
	}
	secret := sha256.Sum256([]byte(token))
	slots := make(chan struct{}, 2)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /v1/render", func(w http.ResponseWriter, r *http.Request) {
		auth := r.Header.Get("Authorization")
		if !strings.HasPrefix(auth, "Bearer ") || len(auth) > 263 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		provided := sha256.Sum256([]byte(auth[7:]))
		if subtle.ConstantTimeCompare(secret[:], provided[:]) != 1 {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		select {
		case slots <- struct{}{}:
			defer func() { <-slots }()
		default:
			http.Error(w, "renderer busy", http.StatusTooManyRequests)
			return
		}
		renderRequest(w, r)
	})
	return mux, nil
}

func renderRequest(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, MaxBodyBytes)
	scene, err := Decode(r.Body)
	if err != nil {
		http.Error(w, "invalid scene", http.StatusBadRequest)
		return
	}
	var output bytes.Buffer
	if err := EncodePNG(r.Context(), &output, scene); err != nil {
		http.Error(w, "render failed", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = output.WriteTo(w)
}
