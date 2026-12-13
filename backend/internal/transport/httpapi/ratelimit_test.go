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

package httpapi

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func serveRequest(
	router http.Handler,
	method, path, body, remoteAddr, forwardedFor string,
) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if remoteAddr != "" {
		req.RemoteAddr = remoteAddr
	}
	if forwardedFor != "" {
		req.Header.Set("X-Forwarded-For", forwardedFor)
	}
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func rateLimitedHandler(t *testing.T, authPerMinute, elevationPerMinute int) *Handler {
	t.Helper()
	h, _ := newTestHandlerWithOptions(testElevation{}, Options{
		RateLimit: RateLimitOptions{
			AuthPerMinute:      authPerMinute,
			ElevationPerMinute: elevationPerMinute,
		},
	})
	return h
}

func TestAuthRateLimitIsSharedPerIP(t *testing.T) {
	h := rateLimitedHandler(t, 2, 100)
	router := h.Router([]string{"http://localhost:5173"})
	const remote = "203.0.113.10:4000"

	first := serveRequest(router, http.MethodPost, "/api/v1/auth/register",
		`{"email":"one@example.com","password":"correct-horse"}`, remote, "")
	if first.Code != http.StatusCreated {
		t.Fatalf("first register status = %d: %s", first.Code, first.Body.String())
	}

	// Login uses the same per-IP auth budget as registration.
	second := serveRequest(router, http.MethodPost, "/api/v1/auth/login",
		`{"email":"one@example.com","password":"wrong-password"}`, remote, "")
	if second.Code != http.StatusUnauthorized {
		t.Fatalf("login status = %d: %s", second.Code, second.Body.String())
	}

	third := serveRequest(router, http.MethodPost, "/api/v1/auth/register",
		`{"email":"two@example.com","password":"correct-horse"}`, remote, "")
	if third.Code != http.StatusTooManyRequests {
		t.Fatalf("third auth status = %d, want 429: %s", third.Code, third.Body.String())
	}
	if third.Header().Get("Retry-After") == "" {
		t.Fatal("rate-limited response is missing Retry-After")
	}
	var payload struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal(third.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode rate limit error: %v", err)
	}
	if payload.Error != "rate_limited" {
		t.Fatalf("error = %q, want rate_limited", payload.Error)
	}
}

func TestRateLimitSeparatesClients(t *testing.T) {
	h := rateLimitedHandler(t, 1, 100)
	router := h.Router([]string{"http://localhost:5173"})

	first := serveRequest(router, http.MethodPost, "/api/v1/auth/register",
		`{"email":"one@example.com","password":"correct-horse"}`, "203.0.113.10:4000", "")
	if first.Code != http.StatusCreated {
		t.Fatalf("first register status = %d: %s", first.Code, first.Body.String())
	}
	again := serveRequest(router, http.MethodPost, "/api/v1/auth/register",
		`{"email":"two@example.com","password":"correct-horse"}`, "203.0.113.10:4000", "")
	if again.Code != http.StatusTooManyRequests {
		t.Fatalf("same ip status = %d, want 429", again.Code)
	}
	other := serveRequest(router, http.MethodPost, "/api/v1/auth/register",
		`{"email":"three@example.com","password":"correct-horse"}`, "203.0.113.11:4000", "")
	if other.Code != http.StatusCreated {
		t.Fatalf("other ip status = %d, want 201: %s", other.Code, other.Body.String())
	}
}

func TestRateLimitIgnoresSpoofedForwardedFor(t *testing.T) {
	h := rateLimitedHandler(t, 1, 100)
	router := h.Router([]string{"http://localhost:5173"})
	const remote = "203.0.113.10:4000"

	first := serveRequest(router, http.MethodPost, "/api/v1/auth/register",
		`{"email":"one@example.com","password":"correct-horse"}`, remote, "198.51.100.1")
	if first.Code != http.StatusCreated {
		t.Fatalf("first register status = %d: %s", first.Code, first.Body.String())
	}
	second := serveRequest(router, http.MethodPost, "/api/v1/auth/register",
		`{"email":"two@example.com","password":"correct-horse"}`, remote, "198.51.100.2")
	if second.Code != http.StatusTooManyRequests {
		t.Fatalf("spoofed X-Forwarded-For bypassed limit: %d", second.Code)
	}
}

func TestElevationRateLimit(t *testing.T) {
	h := rateLimitedHandler(t, 100, 2)
	router := h.Router([]string{"http://localhost:5173"})
	const remote = "203.0.113.10:4000"
	body := `{"points":[{"lat":1,"lon":2}]}`

	for i := 0; i < 2; i++ {
		rec := serveRequest(router, http.MethodPost, "/api/v1/elevation/batch", body, remote, "")
		if rec.Code != http.StatusOK {
			t.Fatalf("request %d status = %d: %s", i+1, rec.Code, rec.Body.String())
		}
	}
	third := serveRequest(router, http.MethodPost, "/api/v1/elevation/batch", body, remote, "")
	if third.Code != http.StatusTooManyRequests {
		t.Fatalf("third elevation status = %d, want 429: %s", third.Code, third.Body.String())
	}
}

func TestZeroLimitDisablesOnlyThatBucket(t *testing.T) {
	h, _ := newTestHandlerWithOptions(testElevation{}, Options{
		RateLimit: RateLimitOptions{
			Configured:         true,
			AuthPerMinute:      0,
			ElevationPerMinute: 1,
		},
	})
	router := h.Router([]string{"http://localhost:5173"})
	const remote = "203.0.113.10:4000"

	for i := 0; i < 5; i++ {
		rec := serveRequest(router, http.MethodPost, "/api/v1/auth/login",
			`{"email":"nobody@example.com","password":"wrong-password"}`, remote, "")
		if rec.Code == http.StatusTooManyRequests {
			t.Fatalf("auth bucket should be disabled: %s", rec.Body.String())
		}
	}

	body := `{"points":[{"lat":1,"lon":2}]}`
	first := serveRequest(router, http.MethodPost, "/api/v1/elevation/batch", body, remote, "")
	if first.Code != http.StatusOK {
		t.Fatalf("first elevation status = %d: %s", first.Code, first.Body.String())
	}
	second := serveRequest(router, http.MethodPost, "/api/v1/elevation/batch", body, remote, "")
	if second.Code != http.StatusTooManyRequests {
		t.Fatalf("elevation bucket should still be active: %d", second.Code)
	}
}

func TestRateLimiterResetsAfterWindow(t *testing.T) {
	limiter := newRateLimiter(time.Minute)
	now := time.Date(2026, 12, 12, 10, 0, 0, 0, time.UTC)

	if allowed, _ := limiter.allow("client", 1, now); !allowed {
		t.Fatal("first request should be allowed")
	}
	if allowed, _ := limiter.allow("client", 1, now.Add(30*time.Second)); allowed {
		t.Fatal("second request in the same window should be limited")
	}
	if allowed, _ := limiter.allow("client", 1, now.Add(time.Minute+time.Second)); !allowed {
		t.Fatal("request after the window should be allowed again")
	}
}
