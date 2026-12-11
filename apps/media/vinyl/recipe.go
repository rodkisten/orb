package vinyl

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
)

// MaxRecipeLength bounds inline URL recipes. Larger scenes require stored recipes.
const MaxRecipeLength = 4096

// EncodeRecipe serializes a validated scene into URL-safe base64.
func EncodeRecipe(scene Scene) (string, error) {
	if err := scene.Validate(); err != nil {
		return "", err
	}
	data, err := json.Marshal(scene)
	if err != nil {
		return "", err
	}
	recipe := base64.RawURLEncoding.EncodeToString(data)
	if len(recipe) > MaxRecipeLength {
		return "", fmt.Errorf("recipe exceeds URL budget")
	}
	return recipe, nil
}

// DecodeRecipe validates an inline recipe before rendering.
func DecodeRecipe(recipe string) (Scene, error) {
	if len(recipe) == 0 || len(recipe) > MaxRecipeLength {
		return Scene{}, fmt.Errorf("invalid recipe length")
	}
	data, err := base64.RawURLEncoding.Strict().DecodeString(recipe)
	if err != nil {
		return Scene{}, err
	}
	return Decode(strings.NewReader(string(data)))
}
