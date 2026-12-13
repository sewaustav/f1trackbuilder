// Copyright (C) 2026 Vsevolod Ustav
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <https://www.gnu.org/licenses/>.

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
