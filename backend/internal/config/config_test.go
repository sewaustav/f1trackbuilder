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

package config

import (
	"testing"
	"time"
)

func TestDatabaseURLFromPool(t *testing.T) {
	t.Setenv("DATABASE_URL", "")
	t.Setenv("POSTGRES_HOST", "localhost")
	t.Setenv("POSTGRES_PORT", "5433")
	t.Setenv("POSTGRES_DB", "testdb")
	t.Setenv("POSTGRES_USER", "user")
	t.Setenv("POSTGRES_PASSWORD", "secret")

	got := databaseURL()
	want := "postgres://user:secret@localhost:5433/testdb?sslmode=disable"
	if got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestDatabaseURLOverride(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://custom")
	if got := databaseURL(); got != "postgres://custom" {
		t.Fatalf("got %q", got)
	}
}

func TestLoadDefaults(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://custom")
	t.Setenv("BACKEND_PORT", "")
	t.Setenv("CORS_ORIGINS", "")
	t.Setenv("ELEVATION_MAX_BATCH", "")
	t.Setenv("ELEVATION_PROVIDER", "terrarium")
	t.Setenv("AUTH_ACCESS_TTL_MINUTES", "")
	t.Setenv("AUTH_REFRESH_TTL_HOURS", "")
	t.Setenv("AUTH_SESSION_TTL_HOURS", "")
	t.Setenv("RATE_LIMIT_ENABLED", "")
	t.Setenv("RATE_LIMIT_AUTH_PER_MINUTE", "")
	t.Setenv("RATE_LIMIT_ELEVATION_PER_MINUTE", "")
	t.Setenv("TRUSTED_PROXIES", "")

	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.BackendPort != "8080" {
		t.Fatalf("backend port: got %q", cfg.BackendPort)
	}
	if cfg.Elevation.MaxBatchSize != 512 {
		t.Fatalf("max batch: got %d", cfg.Elevation.MaxBatchSize)
	}
	if cfg.DatabaseURL != "postgres://custom" {
		t.Fatalf("database url: got %q", cfg.DatabaseURL)
	}
	if cfg.Auth.AccessTTL != time.Hour {
		t.Fatalf("access ttl: got %s", cfg.Auth.AccessTTL)
	}
	if cfg.Auth.RefreshTTL != 720*time.Hour {
		t.Fatalf("refresh ttl: got %s", cfg.Auth.RefreshTTL)
	}
	if !cfg.RateLimit.Enabled {
		t.Fatal("rate limiting should be enabled by default")
	}
	if cfg.RateLimit.AuthPerMinute != 20 ||
		cfg.RateLimit.ElevationPerMinute != 120 {
		t.Fatalf("rate limit defaults: %+v", cfg.RateLimit)
	}
	if len(cfg.TrustedProxies) != 0 {
		t.Fatalf("trusted proxies: got %v", cfg.TrustedProxies)
	}
	if len(cfg.CORSOrigins) != 2 ||
		cfg.CORSOrigins[0] != "http://localhost:5173" ||
		cfg.CORSOrigins[1] != "http://127.0.0.1:5173" {
		t.Fatalf("cors origins: got %v", cfg.CORSOrigins)
	}
}

func TestRateLimitConfigOverrides(t *testing.T) {
	t.Setenv("DATABASE_URL", "postgres://custom")
	t.Setenv("RATE_LIMIT_ENABLED", "false")
	t.Setenv("RATE_LIMIT_AUTH_PER_MINUTE", "5")
	t.Setenv("RATE_LIMIT_ELEVATION_PER_MINUTE", "-1")
	t.Setenv("TRUSTED_PROXIES", "10.0.0.0/8, 192.168.0.1")

	cfg, err := Load()
	if err != nil {
		t.Fatal(err)
	}
	if cfg.RateLimit.Enabled {
		t.Fatal("rate limiting should be disabled")
	}
	if cfg.RateLimit.AuthPerMinute != 5 {
		t.Fatalf("auth limit: got %d", cfg.RateLimit.AuthPerMinute)
	}
	if cfg.RateLimit.ElevationPerMinute != 0 {
		t.Fatalf("negative elevation limit should clamp to 0: got %d", cfg.RateLimit.ElevationPerMinute)
	}
	if len(cfg.TrustedProxies) != 2 ||
		cfg.TrustedProxies[0] != "10.0.0.0/8" ||
		cfg.TrustedProxies[1] != "192.168.0.1" {
		t.Fatalf("trusted proxies: got %v", cfg.TrustedProxies)
	}
}

func TestRefreshTTLFallsBackToLegacyName(t *testing.T) {
	t.Setenv("AUTH_REFRESH_TTL_HOURS", "")
	t.Setenv("AUTH_SESSION_TTL_HOURS", "48")
	if got := refreshTTL(); got != 48*time.Hour {
		t.Fatalf("refresh ttl: got %s", got)
	}

	t.Setenv("AUTH_REFRESH_TTL_HOURS", "12")
	if got := refreshTTL(); got != 12*time.Hour {
		t.Fatalf("refresh ttl override: got %s", got)
	}
}
