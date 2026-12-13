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

// Package server wires services and exposes the HTTP server lifecycle.
package server

import (
	"context"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/sewaustav/f1trackbuilder/backend/internal/auth"
	"github.com/sewaustav/f1trackbuilder/backend/internal/config"
	elevprovider "github.com/sewaustav/f1trackbuilder/backend/internal/elevation"
	"github.com/sewaustav/f1trackbuilder/backend/internal/repository"
	authsvc "github.com/sewaustav/f1trackbuilder/backend/internal/service/auth"
	elevsvc "github.com/sewaustav/f1trackbuilder/backend/internal/service/elevation"
	projectsvc "github.com/sewaustav/f1trackbuilder/backend/internal/service/project"
	"github.com/sewaustav/f1trackbuilder/backend/internal/transport/httpapi"
)

type Server struct {
	http *http.Server
	auth *authsvc.Service
}

func New(cfg config.Config, repo repository.Store) *Server {
	if cfg.AppEnv == "production" {
		gin.SetMode(gin.ReleaseMode)
	}
	authService := authsvc.New(repo, authsvc.Config{
		AccessTTL:         cfg.Auth.AccessTTL,
		RefreshTTL:        cfg.Auth.RefreshTTL,
		BcryptCost:        cfg.Auth.BcryptCost,
		AllowRegistration: cfg.Auth.AllowRegistration,
		OAuth:             oauthRegistry(cfg.Auth.OAuth.Providers),
	})
	projectService := projectsvc.New(repo)

	elevationProvider := elevprovider.NewProvider(
		cfg.Elevation.Provider,
		cfg.Elevation.TileURL,
		cfg.Elevation.Timeout,
		repo.Repos().ElevationCache,
		cfg.Elevation.CacheTTL,
	)
	elevationService := elevsvc.New(elevationProvider, cfg.Elevation.MaxBatchSize)

	handler := httpapi.New(authService, projectService, elevationService, httpapi.Options{
		FrontendURL:    cfg.Auth.OAuth.FrontendURL,
		SecureCookies:  cfg.AppEnv == "production",
		HealthCheck:    repo.Ping,
		TrustedProxies: cfg.TrustedProxies,
		RateLimit: httpapi.RateLimitOptions{
			Configured:         true,
			Disabled:           !cfg.RateLimit.Enabled,
			AuthPerMinute:      cfg.RateLimit.AuthPerMinute,
			ElevationPerMinute: cfg.RateLimit.ElevationPerMinute,
		},
	})

	return &Server{
		http: &http.Server{
			Addr:              ":" + cfg.BackendPort,
			Handler:           handler.Router(cfg.CORSOrigins),
			ReadHeaderTimeout: 10 * time.Second,
			ReadTimeout:       30 * time.Second,
			WriteTimeout:      60 * time.Second,
			IdleTimeout:       120 * time.Second,
		},
		auth: authService,
	}
}

func (s *Server) Addr() string {
	return s.http.Addr
}

func (s *Server) ListenAndServe() error {
	return s.http.ListenAndServe()
}

func (s *Server) Shutdown(ctx context.Context) error {
	return s.http.Shutdown(ctx)
}

// StartCleanup runs periodic session cleanup until ctx ends.
func (s *Server) StartCleanup(ctx context.Context) {
	s.auth.CleanupSessions(ctx)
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
