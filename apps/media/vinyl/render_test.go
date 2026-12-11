package vinyl

import (
	"bytes"
	"context"
	"image/color"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func testScene() Scene {
	return Scene{Version: 1, Width: 120, Height: 100, Background: "#101020", Layers: []Layer{
		{Type: "rect", X: 10, Y: 10, Width: 100, Height: 80, Radius: 8, Fill: "#FF0000"},
		{Type: "ellipse", X: 40, Y: 30, Width: 40, Height: 40, Fill: "#00FF00"},
	}}
}

func TestRender(t *testing.T) {
	img, err := Render(context.Background(), testScene())
	if err != nil {
		t.Fatal(err)
	}
	if img.Bounds().Dx() != 120 || img.Bounds().Dy() != 100 {
		t.Fatal("incorrect bounds")
	}
	cases := []struct {
		x, y int
		want color.NRGBA
	}{
		{0, 0, color.NRGBA{16, 16, 32, 255}},
		{20, 20, color.NRGBA{255, 0, 0, 255}},
		{60, 50, color.NRGBA{0, 255, 0, 255}},
	}
	for _, tc := range cases {
		got := color.NRGBAModel.Convert(img.At(tc.x, tc.y))
		if got != tc.want {
			t.Errorf("pixel (%d,%d): got %v, want %v", tc.x, tc.y, got, tc.want)
		}
	}
}

func TestGradientAndText(t *testing.T) {
	scene := Scene{Version: 1, Width: 160, Height: 100, Layers: []Layer{
		{Type: "rect", Width: 160, Height: 100, Fill: "#000000", FillEnd: "#222222"},
		{Type: "text", X: 10, Y: 10, Width: 140, Height: 80, Fill: "#FFFFFF", Text: "Vinyl", FontSize: 24, Font: "bold"},
	}}
	img, err := Render(context.Background(), scene)
	if err != nil {
		t.Fatal(err)
	}
	if img.At(0, 0) == img.At(159, 99) {
		t.Fatal("gradient missing")
	}
	for y := 10; y < 90; y++ {
		for x := 10; x < 150; x++ {
			r, _, _, _ := img.At(x, y).RGBA()
			if r > 0xcccc {
				return
			}
		}
	}
	t.Fatal("text missing")
}

func TestInvalidScenes(t *testing.T) {
	for _, scene := range []Scene{
		{Version: 2, Width: 1, Height: 1},
		{Version: 1, Width: 4096, Height: 4096},
		{Version: 1, Width: 100, Height: 100, Layers: []Layer{{Type: "image", Width: 100, Height: 100, Fill: "#FFFFFF"}}},
		{Version: 1, Width: 100, Height: 100, Background: "red"},
	} {
		if err := scene.Validate(); err == nil {
			t.Fatalf("accepted invalid scene: %+v", scene)
		}
	}
}

func TestDecode(t *testing.T) {
	for _, input := range []string{
		`{"version":1,"width":10,"height":10,"unknown":true}`,
		`{"version":1,"width":10,"height":10} {}`,
	} {
		if _, err := Decode(strings.NewReader(input)); err == nil {
			t.Fatal("accepted invalid JSON")
		}
	}
}

func TestCancelledRender(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := Render(ctx, testScene()); err == nil {
		t.Fatal("accepted cancelled context")
	}
}

func TestHTTP(t *testing.T) {
	token := strings.Repeat("a", 32)
	handler, err := NewHandler(token)
	if err != nil {
		t.Fatal(err)
	}
	payload := `{"version":1,"width":10,"height":10,"background":"#FFFFFF"}`
	for _, tc := range []struct {
		token, body string
		status      int
	}{
		{"", payload, http.StatusUnauthorized},
		{token, "bad", http.StatusBadRequest},
		{token, strings.Repeat(" ", MaxBodyBytes+1) + payload, http.StatusBadRequest},
		{token, payload, http.StatusOK},
	} {
		req := httptest.NewRequest(http.MethodPost, "/v1/render", strings.NewReader(tc.body))
		req.Header.Set("Authorization", "Bearer "+tc.token)
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if rec.Code != tc.status {
			t.Fatalf("status %d, expected %d", rec.Code, tc.status)
		}
		if rec.Code == http.StatusOK {
			if rec.Header().Get("Content-Type") != "image/png" {
				t.Fatal("wrong response type")
			}
			img, err := png.Decode(bytes.NewReader(rec.Body.Bytes()))
			if err != nil || img.Bounds().Dx() != 10 {
				t.Fatal("invalid PNG response")
			}
		}
	}
}
