package vinyl

import (
	"encoding/json"
	"fmt"
	"io"
)

// Decode reads exactly one scene and rejects unknown fields.
func Decode(reader io.Reader) (Scene, error) {
	var scene Scene
	decoder := json.NewDecoder(reader)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&scene); err != nil {
		return Scene{}, err
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return Scene{}, fmt.Errorf("expected exactly one scene")
	}
	if err := scene.Validate(); err != nil {
		return Scene{}, err
	}
	return scene, nil
}
