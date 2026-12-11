package vinyl

import (
	"bytes"
	"crypto/sha256"
	"crypto/subtle"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// NewHandler creates a private, bounded rendering endpoint.
func NewHandler(token string) (http.Handler, error) {
	return NewSignedHandler(token, nil)
}

// NewSignedHandler optionally enables expiring GET recipes.
func NewSignedHandler(token string, key []byte) (http.Handler, error) {
	if len(key) != 0 && (len(key) < 32 || string(key) == token) {
		return nil, fmt.Errorf("invalid independent signing key")
	}
	key = bytes.Clone(key)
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
	if len(key) != 0 {
		mux.HandleFunc("GET /v1/render.png", func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Cache-Control", "no-store")
			if len(r.URL.RawQuery) > MaxRecipeLength+256 {
				http.Error(w, "query too long", http.StatusBadRequest)
				return
			}
			q, err := url.ParseQuery(r.URL.RawQuery)
			if err != nil || len(q) != 3 || len(q["recipe"]) != 1 || len(q["expires"]) != 1 || len(q["sig"]) != 1 {
				http.Error(w, "invalid query", http.StatusBadRequest)
				return
			}
			expires, err := strconv.ParseInt(q.Get("expires"), 10, 64)
			if err != nil || strconv.FormatInt(expires, 10) != q.Get("expires") {
				http.Error(w, "invalid expiration", http.StatusBadRequest)
				return
			}
			scene, err := VerifyRecipe(key, q.Get("recipe"), expires, q.Get("sig"), time.Now())
			if err != nil {
				http.Error(w, "invalid recipe", http.StatusUnauthorized)
				return
			}
			select {
			case slots <- struct{}{}:
				defer func() { <-slots }()
			default:
				http.Error(w, "renderer busy", http.StatusTooManyRequests)
				return
			}
			renderScene(w, r, scene)
		})
	}
	return mux, nil
}

func renderRequest(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, MaxBodyBytes)
	scene, err := Decode(r.Body)
	if err != nil {
		http.Error(w, "invalid scene", http.StatusBadRequest)
		return
	}
	renderScene(w, r, scene)
}

func renderScene(w http.ResponseWriter, r *http.Request, scene Scene) {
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
