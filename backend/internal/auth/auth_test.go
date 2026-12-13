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
	"strings"
	"testing"
)

func TestEmailNormalizationAndValidation(t *testing.T) {
	tests := []struct {
		input string
		valid bool
	}{
		{"  Driver@Example.COM ", true},
		{"driver@example.com", true},
		{"not-an-email", false},
		{"", false},
	}
	for _, tt := range tests {
		err := ValidateEmail(tt.input)
		if tt.valid && err != nil {
			t.Fatalf("ValidateEmail(%q) = %v, want nil", tt.input, err)
		}
		if !tt.valid && err == nil {
			t.Fatalf("ValidateEmail(%q) = nil, want error", tt.input)
		}
	}
	if got := NormalizeEmail("  Driver@Example.COM "); got != "driver@example.com" {
		t.Fatalf("NormalizeEmail = %q", got)
	}
}

func TestPasswordPolicyAndHashing(t *testing.T) {
	if err := ValidatePassword("short"); err == nil {
		t.Fatal("short password accepted")
	}
	if err := ValidatePassword(strings.Repeat("a", MaxPasswordLength+1)); err == nil {
		t.Fatal("overlong password accepted")
	}

	hash, err := HashPassword("correct-horse", 4)
	if err != nil {
		t.Fatalf("HashPassword: %v", err)
	}
	if err := VerifyPassword(hash, "correct-horse"); err != nil {
		t.Fatalf("VerifyPassword: %v", err)
	}
	if err := VerifyPassword(hash, "wrong-horse"); err == nil {
		t.Fatal("wrong password accepted")
	}
}

func TestSessionToken(t *testing.T) {
	token, tokenHash, err := NewSessionToken()
	if err != nil {
		t.Fatalf("NewSessionToken: %v", err)
	}
	if token == "" || tokenHash == "" || token == tokenHash {
		t.Fatalf("unexpected token pair: %q %q", token, tokenHash)
	}
	if HashToken(token) != tokenHash {
		t.Fatal("HashToken does not match NewSessionToken")
	}

	other, _, err := NewSessionToken()
	if err != nil {
		t.Fatalf("NewSessionToken: %v", err)
	}
	if other == token {
		t.Fatal("session tokens repeat")
	}
}

func TestOAuthState(t *testing.T) {
	state, err := NewOAuthState()
	if err != nil {
		t.Fatalf("NewOAuthState: %v", err)
	}
	if err := ValidOAuthState(state, state); err != nil {
		t.Fatalf("ValidOAuthState: %v", err)
	}
	if err := ValidOAuthState(state, state+"x"); err == nil {
		t.Fatal("mismatched state accepted")
	}
	if err := ValidOAuthState("", state); err == nil {
		t.Fatal("empty cookie state accepted")
	}
}

func TestOAuthRegistry(t *testing.T) {
	google := GoogleProvider("id", "secret", "http://localhost/callback")
	github := GitHubProvider("id", "secret", "http://localhost/callback")
	registry := NewOAuthRegistry([]OAuthProvider{google, github})

	names := registry.Names()
	if len(names) != 2 || names[0] != "google" || names[1] != "github" {
		t.Fatalf("Names = %v", names)
	}
	provider, ok := registry.Get("GOOGLE")
	if !ok || provider.Name != "google" {
		t.Fatalf("Get(GOOGLE) = %+v, %v", provider, ok)
	}
	if _, ok := registry.Get("unknown"); ok {
		t.Fatal("unknown provider resolved")
	}
	if _, ok := (*OAuthRegistry)(nil).Get("google"); ok {
		t.Fatal("nil registry resolved a provider")
	}
	if len((*OAuthRegistry)(nil).Names()) != 0 {
		t.Fatal("nil registry returned names")
	}
}

func TestOAuthProvidersCannotBeUsedWithoutProfile(t *testing.T) {
	registry := NewOAuthRegistry([]OAuthProvider{
		{Name: "broken"},
		{Name: "also-broken", OAuth: GoogleProvider("a", "b", "c").OAuth},
	})
	if names := registry.Names(); len(names) != 0 {
		t.Fatalf("incomplete providers registered: %v", names)
	}
}
