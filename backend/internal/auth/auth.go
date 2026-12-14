// Package auth contains credential hashing and opaque access/refresh token
// helpers.
//
// The intent is to keep identity providers pluggable: password auth uses
// bcrypt, while OAuth2 providers can be added later behind the same user and
// identity tables without changing session handling.
package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"net/mail"
	"strings"
	"unicode/utf8"

	"golang.org/x/crypto/bcrypt"
)

const (
	MinPasswordLength = 8
	// bcrypt only considers the first 72 bytes; rejecting longer input avoids
	// silently equivalent passwords and avoids bcrypt errors.
	MaxPasswordLength = 72
	MaxEmailLength    = 254
	sessionTokenBytes = 32
)

// NormalizeEmail lowercases and trims an email so uniqueness is predictable.
func NormalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

// ValidateEmail checks both syntax and length. `mail.ParseAddress` accepts
// display-name forms, so require the parsed address to match the input.
func ValidateEmail(email string) error {
	normalized := NormalizeEmail(email)
	if normalized == "" {
		return errors.New("email is required")
	}
	if len(normalized) > MaxEmailLength {
		return errors.New("email is too long")
	}
	parsed, err := mail.ParseAddress(normalized)
	if err != nil || parsed.Address != normalized {
		return errors.New("invalid email")
	}
	return nil
}

// ValidatePassword enforces a small, predictable password policy.
func ValidatePassword(password string) error {
	length := utf8.RuneCountInString(password)
	if length < MinPasswordLength {
		return fmt.Errorf("password must be at least %d characters", MinPasswordLength)
	}
	if len(password) > MaxPasswordLength {
		return fmt.Errorf("password must be at most %d bytes", MaxPasswordLength)
	}
	return nil
}

// HashPassword returns a bcrypt hash. Cost is clamped to bcrypt's supported
// range so a misconfigured environment cannot make logins impractically slow.
func HashPassword(password string, cost int) (string, error) {
	if cost < bcrypt.MinCost {
		cost = bcrypt.MinCost
	}
	if cost > bcrypt.MaxCost {
		cost = bcrypt.MaxCost
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), cost)
	if err != nil {
		return "", err
	}
	return string(hash), nil
}

// VerifyPassword compares a plaintext password with a bcrypt hash.
func VerifyPassword(hash, password string) error {
	return bcrypt.CompareHashAndPassword([]byte(hash), []byte(password))
}

// NewSessionToken creates an opaque access/refresh token and its storage hash.
func NewSessionToken() (token, tokenHash string, err error) {
	buf := make([]byte, sessionTokenBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", "", fmt.Errorf("generate session token: %w", err)
	}
	token = base64.RawURLEncoding.EncodeToString(buf)
	return token, HashToken(token), nil
}

// HashToken returns the SHA-256 hex digest stored in the sessions table.
func HashToken(token string) string {
	sum := sha256.Sum256([]byte(token))
	return hex.EncodeToString(sum[:])
}
