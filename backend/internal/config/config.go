package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	AppEnv          string
	LogLevel        string
	BackendPort     string
	DatabaseURL     string
	CORSOrigins     []string
	Elevation       Elevation
	ShutdownTimeout time.Duration
}

type Elevation struct {
	Provider     string
	TileURL      string
	CacheTTL     time.Duration
	Timeout      time.Duration
	MaxBatchSize int
}

func Load() (Config, error) {
	cfg := Config{
		AppEnv:          env("APP_ENV", "development"),
		LogLevel:        env("LOG_LEVEL", "info"),
		BackendPort:     env("BACKEND_PORT", "8080"),
		DatabaseURL:     databaseURL(),
		CORSOrigins:     splitCSV(env("CORS_ORIGINS", "http://localhost:5173")),
		ShutdownTimeout: 10 * time.Second,
		Elevation: Elevation{
			Provider:     env("ELEVATION_PROVIDER", "terrarium"),
			TileURL:      env("ELEVATION_TILE_URL", "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"),
			CacheTTL:     time.Duration(envInt("ELEVATION_CACHE_TTL_HOURS", 720)) * time.Hour,
			Timeout:      time.Duration(envInt("ELEVATION_TIMEOUT_SECONDS", 10)) * time.Second,
			MaxBatchSize: envInt("ELEVATION_MAX_BATCH", 512),
		},
	}

	if cfg.DatabaseURL == "" {
		return Config{}, fmt.Errorf("database config is empty: set DATABASE_URL or POSTGRES_*")
	}
	if cfg.Elevation.Provider != "terrarium" {
		return Config{}, fmt.Errorf("unsupported ELEVATION_PROVIDER %q (supported: terrarium)", cfg.Elevation.Provider)
	}
	return cfg, nil
}

func databaseURL() string {
	if v := strings.TrimSpace(os.Getenv("DATABASE_URL")); v != "" {
		return v
	}
	host := env("POSTGRES_HOST", "localhost")
	port := env("POSTGRES_PORT", "5432")
	db := env("POSTGRES_DB", "f1trackbuilder")
	user := env("POSTGRES_USER", "f1tb")
	pass := os.Getenv("POSTGRES_PASSWORD")
	if host == "" || db == "" || user == "" {
		return ""
	}
	return fmt.Sprintf("postgres://%s:%s@%s:%s/%s?sslmode=disable", user, pass, host, port, db)
}

func env(key, def string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return def
}

func envInt(key string, def int) int {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return def
	}
	return n
}

func splitCSV(v string) []string {
	parts := strings.Split(v, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p != "" {
			out = append(out, p)
		}
	}
	return out
}
