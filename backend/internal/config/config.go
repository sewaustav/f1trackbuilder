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
	Auth            Auth
	ShutdownTimeout time.Duration
}

type Auth struct {
	// AccessTTL is short-lived; clients exchange RefreshTTL tokens for a new
	// access token. The refresh expiry slides forward on every refresh.
	AccessTTL         time.Duration
	RefreshTTL        time.Duration
	BcryptCost        int
	AllowRegistration bool
	OAuth             OAuth
}

// OAuth holds the frontend return URL and the configured providers. Provider
// constructors live in the auth package; config only carries credentials.
type OAuth struct {
	FrontendURL string
	Providers   []OAuthProvider
}

type OAuthProvider struct {
	Name         string
	ClientID     string
	ClientSecret string
	RedirectURL  string
}

type Elevation struct {
	Provider     string
	TileURL      string
	CacheTTL     time.Duration
	Timeout      time.Duration
	MaxBatchSize int
}

func Load() (Config, error) {
	corsOrigins := splitCSV(env("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173"))
	cfg := Config{
		AppEnv:          env("APP_ENV", "development"),
		LogLevel:        env("LOG_LEVEL", "info"),
		BackendPort:     env("BACKEND_PORT", "8080"),
		DatabaseURL:     databaseURL(),
		CORSOrigins:     corsOrigins,
		ShutdownTimeout: 10 * time.Second,
		Elevation: Elevation{
			Provider:     env("ELEVATION_PROVIDER", "terrarium"),
			TileURL:      env("ELEVATION_TILE_URL", "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"),
			CacheTTL:     time.Duration(envInt("ELEVATION_CACHE_TTL_HOURS", 720)) * time.Hour,
			Timeout:      time.Duration(envInt("ELEVATION_TIMEOUT_SECONDS", 10)) * time.Second,
			MaxBatchSize: envInt("ELEVATION_MAX_BATCH", 512),
		},
		Auth: Auth{
			AccessTTL:         time.Duration(envInt("AUTH_ACCESS_TTL_MINUTES", 60)) * time.Minute,
			RefreshTTL:        refreshTTL(),
			BcryptCost:        envInt("AUTH_BCRYPT_COST", 12),
			AllowRegistration: envBool("AUTH_ALLOW_REGISTRATION", true),
			OAuth: OAuth{
				FrontendURL: env("OAUTH_FRONTEND_URL", firstOrigin(corsOrigins)),
				Providers:   oauthProviders(),
			},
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

func envBool(key string, def bool) bool {
	v := strings.TrimSpace(os.Getenv(key))
	if v == "" {
		return def
	}
	parsed, err := strconv.ParseBool(v)
	if err != nil {
		return def
	}
	return parsed
}

// refreshTTL accepts the new AUTH_REFRESH_TTL_HOURS name and falls back to the
// previous AUTH_SESSION_TTL_HOURS for existing deployments.
func refreshTTL() time.Duration {
	if v := strings.TrimSpace(os.Getenv("AUTH_REFRESH_TTL_HOURS")); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return time.Duration(n) * time.Hour
		}
	}
	return time.Duration(envInt("AUTH_SESSION_TTL_HOURS", 720)) * time.Hour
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

func firstOrigin(origins []string) string {
	if len(origins) > 0 {
		return origins[0]
	}
	return "http://localhost:5173"
}

// oauthProviders returns providers that have complete credentials. Missing
// credentials are not an error: the provider is simply not advertised.
func oauthProviders() []OAuthProvider {
	base := strings.TrimRight(env("OAUTH_REDIRECT_BASE_URL", "http://localhost:8080"), "/")
	candidates := []OAuthProvider{
		{
			Name:         "google",
			ClientID:     env("OAUTH_GOOGLE_CLIENT_ID", ""),
			ClientSecret: env("OAUTH_GOOGLE_CLIENT_SECRET", ""),
		},
		{
			Name:         "github",
			ClientID:     env("OAUTH_GITHUB_CLIENT_ID", ""),
			ClientSecret: env("OAUTH_GITHUB_CLIENT_SECRET", ""),
		},
	}
	out := make([]OAuthProvider, 0, len(candidates))
	for _, provider := range candidates {
		if provider.ClientID == "" || provider.ClientSecret == "" {
			continue
		}
		provider.RedirectURL = base + "/api/v1/auth/oauth/" + provider.Name + "/callback"
		out = append(out, provider)
	}
	return out
}
