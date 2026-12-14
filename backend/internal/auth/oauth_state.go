package auth

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"time"
)

const (
	OAuthStateCookie = "f1tb_oauth_state"
	OAuthStateTTL    = 10 * time.Minute
)

// NewOAuthState creates an unpredictable CSRF state value. The value is stored
// in an HttpOnly cookie and echoed back by the provider, so no server-side
// state table is required.
func NewOAuthState() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

func ValidOAuthState(cookieValue, queryValue string) error {
	if cookieValue == "" || queryValue == "" {
		return errors.New("missing oauth state")
	}
	if subtle.ConstantTimeCompare([]byte(cookieValue), []byte(queryValue)) != 1 {
		return errors.New("oauth state mismatch")
	}
	return nil
}
