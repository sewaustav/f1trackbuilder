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
	if len(cfg.CORSOrigins) != 2 ||
		cfg.CORSOrigins[0] != "http://localhost:5173" ||
		cfg.CORSOrigins[1] != "http://127.0.0.1:5173" {
		t.Fatalf("cors origins: got %v", cfg.CORSOrigins)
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
