package vinyl

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"strconv"
	"time"
)

// SignRecipe authenticates an inline recipe and its expiration timestamp.
func SignRecipe(key []byte, recipe string, expires int64) (string, error) {
	if len(key) < 32 || len(recipe) == 0 || len(recipe) > MaxRecipeLength || expires <= 0 {
		return "", fmt.Errorf("invalid signing parameters")
	}
	mac := hmac.New(sha256.New, key)
	_, _ = mac.Write([]byte("vinyl:recipe:v1\n" + strconv.FormatInt(expires, 10) + "\n" + recipe))
	return base64.RawURLEncoding.EncodeToString(mac.Sum(nil)), nil
}

// VerifyRecipe authenticates a recipe before decoding its scene.
func VerifyRecipe(key []byte, recipe string, expires int64, signature string, now time.Time) (Scene, error) {
	if expires <= now.Unix() || expires > now.Add(24*time.Hour).Unix() || len(signature) != 43 {
		return Scene{}, fmt.Errorf("invalid or expired signature")
	}
	expected, err := SignRecipe(key, recipe, expires)
	if err != nil || !hmac.Equal([]byte(expected), []byte(signature)) {
		return Scene{}, fmt.Errorf("invalid signature")
	}
	return DecodeRecipe(recipe)
}
