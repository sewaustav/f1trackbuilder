package config

import "testing"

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
	t.Setenv("ELEVATION_MAX_BATCH", "")
	t.Setenv("ELEVATION_PROVIDER", "terrarium")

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
}
