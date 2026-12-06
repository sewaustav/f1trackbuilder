package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/sewaustav/f1trackbuilder/backend/internal/auth"
	"github.com/sewaustav/f1trackbuilder/backend/internal/config"
	"github.com/sewaustav/f1trackbuilder/backend/internal/elevation"
	"github.com/sewaustav/f1trackbuilder/backend/internal/handler"
	"github.com/sewaustav/f1trackbuilder/backend/internal/store"
)

var version = "dev"

func main() {
	if err := run(); err != nil {
		slog.Error("fatal", "error", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}

	setupLogger(cfg.LogLevel)
	if cfg.AppEnv == "production" {
		gin.SetMode(gin.ReleaseMode)
	}

	slog.Info("starting api", "version", version, "env", cfg.AppEnv)

	startCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	st, err := store.New(startCtx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer st.Close()

	if err := st.Migrate(startCtx); err != nil {
		return err
	}
	slog.Info("database ready")

	elev := elevation.NewProvider(
		cfg.Elevation.Provider,
		cfg.Elevation.TileURL,
		cfg.Elevation.Timeout,
		st,
		cfg.Elevation.CacheTTL,
	)
	h := handler.New(st, elev, handler.Options{
		ElevationMaxBatch: cfg.Elevation.MaxBatchSize,
		SessionTTL:        cfg.Auth.SessionTTL,
		BcryptCost:        cfg.Auth.BcryptCost,
		AllowRegistration: cfg.Auth.AllowRegistration,
		OAuth:             oauthRegistry(cfg.Auth.OAuth.Providers),
		FrontendURL:       cfg.Auth.OAuth.FrontendURL,
		SecureCookies:     cfg.AppEnv == "production",
	})

	srv := &http.Server{
		Addr:              ":" + cfg.BackendPort,
		Handler:           h.Router(cfg.CORSOrigins),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go cleanupSessions(ctx, st)

	errCh := make(chan error, 1)
	go func() {
		slog.Info("http server listening", "addr", srv.Addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
		slog.Info("shutdown signal received")
	}

	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
	defer shutdownCancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		return err
	}
	slog.Info("server stopped")
	return nil
}

func cleanupSessions(ctx context.Context, st *store.Store) {
	ticker := time.NewTicker(6 * time.Hour)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			cleanupCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			if err := st.DeleteExpiredSessions(cleanupCtx); err != nil {
				slog.Warn("session cleanup failed", "error", err)
			}
			cancel()
		}
	}
}

func oauthRegistry(configured []config.OAuthProvider) *auth.OAuthRegistry {
	providers := make([]auth.OAuthProvider, 0, len(configured))
	for _, provider := range configured {
		switch provider.Name {
		case "google":
			providers = append(providers, auth.GoogleProvider(
				provider.ClientID, provider.ClientSecret, provider.RedirectURL,
			))
		case "github":
			providers = append(providers, auth.GitHubProvider(
				provider.ClientID, provider.ClientSecret, provider.RedirectURL,
			))
		}
	}
	return auth.NewOAuthRegistry(providers)
}

func setupLogger(level string) {
	var lvl slog.Level
	switch level {
	case "debug":
		lvl = slog.LevelDebug
	case "warn":
		lvl = slog.LevelWarn
	case "error":
		lvl = slog.LevelError
	default:
		lvl = slog.LevelInfo
	}
	slog.SetDefault(slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{Level: lvl})))
}
