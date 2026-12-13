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

// Package httpapi is the transport layer: it binds requests, calls services
// and maps service errors to HTTP responses.
package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"time"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/sewaustav/f1trackbuilder/backend/internal/apperrors"
	elevprovider "github.com/sewaustav/f1trackbuilder/backend/internal/elevation"
	"github.com/sewaustav/f1trackbuilder/backend/internal/model"
	authsvc "github.com/sewaustav/f1trackbuilder/backend/internal/service/auth"
	elevsvc "github.com/sewaustav/f1trackbuilder/backend/internal/service/elevation"
	projectsvc "github.com/sewaustav/f1trackbuilder/backend/internal/service/project"
)

const maxRequestBodyBytes = 4 << 20

type AuthService interface {
	Register(ctx context.Context, email, password, displayName string) (authsvc.Session, error)
	Login(ctx context.Context, email, password string) (authsvc.Session, error)
	Refresh(ctx context.Context, refreshToken string) (authsvc.Session, error)
	LogoutByAccessToken(ctx context.Context, accessToken string) error
	LogoutByRefreshToken(ctx context.Context, refreshToken string) error
	Authenticate(ctx context.Context, token string) (model.User, string, error)
	Providers() []string
	StartOAuth(name string) (authURL, state string, err error)
	CompleteOAuth(
		ctx context.Context,
		providerName, cookieState, queryState, code string,
	) (authsvc.Session, error)
}

type ProjectService interface {
	Create(ctx context.Context, actorID, projectID uuid.UUID, name string, data json.RawMessage) (projectsvc.SaveResult, error)
	Save(ctx context.Context, cmd projectsvc.SaveCommand) (projectsvc.SaveResult, error)
	Get(ctx context.Context, actorID, projectID uuid.UUID) (model.Project, error)
	List(ctx context.Context, actorID uuid.UUID, limit, offset int) (projectsvc.ListResult, error)
	Delete(ctx context.Context, actorID, projectID uuid.UUID, expectedRevision int) error
}

type ElevationService interface {
	Batch(ctx context.Context, points []elevprovider.Point) (elevsvc.Result, error)
}

type Options struct {
	FrontendURL    string
	SecureCookies  bool
	HealthCheck    func(ctx context.Context) error
	TrustedProxies []string
	RateLimit      RateLimitOptions
}

// RateLimitOptions configures the per-IP request budget applied to sensitive
// endpoints. Zero per-minute values disable that bucket. When Configured is
// false and the limits are left at zero, package defaults are used.
type RateLimitOptions struct {
	Configured         bool
	Disabled           bool
	AuthPerMinute      int
	ElevationPerMinute int
}

const (
	defaultAuthRatePerMinute      = 20
	defaultElevationRatePerMinute = 120
)

type Handler struct {
	auth           AuthService
	projects       ProjectService
	elevation      ElevationService
	frontend       string
	secure         bool
	health         func(ctx context.Context) error
	startedAt      time.Time
	trustedProxies []string
	rateLimit      RateLimitOptions
	limiter        *rateLimiter
}

func New(
	auth AuthService,
	projects ProjectService,
	elevation ElevationService,
	opts Options,
) *Handler {
	if opts.FrontendURL == "" {
		opts.FrontendURL = "http://localhost:5173"
	}
	if !opts.RateLimit.Disabled && !opts.RateLimit.Configured {
		if opts.RateLimit.AuthPerMinute == 0 {
			opts.RateLimit.AuthPerMinute = defaultAuthRatePerMinute
		}
		if opts.RateLimit.ElevationPerMinute == 0 {
			opts.RateLimit.ElevationPerMinute = defaultElevationRatePerMinute
		}
	}
	return &Handler{
		auth:           auth,
		projects:       projects,
		elevation:      elevation,
		frontend:       opts.FrontendURL,
		secure:         opts.SecureCookies,
		health:         opts.HealthCheck,
		startedAt:      time.Now(),
		trustedProxies: opts.TrustedProxies,
		rateLimit:      opts.RateLimit,
		limiter:        newRateLimiter(time.Minute),
	}
}

func (h *Handler) Router(corsOrigins []string) *gin.Engine {
	r := gin.New()
	// Forwarded headers are only trusted when an explicit proxy list is
	// configured. Otherwise a client could spoof X-Forwarded-For and bypass
	// the per-IP rate limits below.
	if err := r.SetTrustedProxies(h.trustedProxies); err != nil {
		slog.Error("invalid trusted proxies, forwarded headers disabled", "error", err)
		_ = r.SetTrustedProxies(nil)
	}
	r.Use(gin.Logger(), gin.Recovery())
	r.Use(cors.New(cors.Config{
		AllowOrigins:     corsOrigins,
		AllowMethods:     []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowHeaders:     []string{"Origin", "Content-Type", "Authorization", "If-Match"},
		ExposeHeaders:    []string{"Content-Length", "ETag"},
		AllowCredentials: false,
		MaxAge:           12 * time.Hour,
	}))

	api := r.Group("/api/v1")
	api.Use(limitBody(maxRequestBodyBytes))
	api.GET("/health", h.handleHealth)

	authRoutes := api.Group("/auth")
	authRoutes.POST("/register", h.limit("auth", h.rateLimit.AuthPerMinute), h.register)
	authRoutes.POST("/login", h.limit("auth", h.rateLimit.AuthPerMinute), h.login)
	authRoutes.POST("/refresh", h.limit("auth", h.rateLimit.AuthPerMinute), h.refresh)
	authRoutes.POST("/logout", h.logout)
	authRoutes.GET("/me", h.requireAuth, h.me)
	authRoutes.GET("/oauth/providers", h.oauthProviders)
	authRoutes.GET(
		"/oauth/:provider/start",
		h.limit("auth", h.rateLimit.AuthPerMinute),
		h.oauthStart,
	)
	authRoutes.GET("/oauth/:provider/callback", h.oauthCallback)

	projects := api.Group("/projects")
	projects.Use(h.requireAuth)
	projects.POST("", h.createProject)
	projects.GET("", h.listProjects)
	projects.GET("/:id", h.getProject)
	projects.PUT("/:id", h.putProject)
	projects.DELETE("/:id", h.deleteProject)

	api.POST(
		"/elevation/batch",
		h.limit("elevation", h.rateLimit.ElevationPerMinute),
		h.batchElevation,
	)

	return r
}

func (h *Handler) handleHealth(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
	defer cancel()

	if h.health != nil {
		if err := h.health(ctx); err != nil {
			c.JSON(http.StatusServiceUnavailable, gin.H{
				"status":   "unavailable",
				"database": "down",
				"uptime":   time.Since(h.startedAt).String(),
			})
			return
		}
	}
	c.JSON(http.StatusOK, gin.H{
		"status":   "ok",
		"database": "up",
		"uptime":   time.Since(h.startedAt).String(),
	})
}

func apiError(c *gin.Context, status int, code, message string) {
	c.JSON(status, gin.H{"error": code, "message": message})
}

func writeError(c *gin.Context, err error) {
	var appErr *apperrors.Error
	if !errors.As(err, &appErr) {
		apiError(c, http.StatusInternalServerError, "internal_error", "internal server error")
		return
	}
	if current, ok := appErr.Details.(model.Project); ok && errors.Is(appErr, apperrors.ErrConflict) {
		c.JSON(statusFor(appErr.Kind), gin.H{
			"error":   appErr.Code,
			"message": appErr.Message,
			"current": current,
		})
		return
	}
	code := appErr.Code
	if code == "" {
		code = "internal_error"
	}
	message := appErr.Message
	if message == "" {
		message = "internal server error"
	}
	c.JSON(statusFor(appErr.Kind), gin.H{"error": code, "message": message})
}

func statusFor(kind error) int {
	switch {
	case errors.Is(kind, apperrors.ErrNotFound):
		return http.StatusNotFound
	case errors.Is(kind, apperrors.ErrConflict):
		return http.StatusConflict
	case errors.Is(kind, apperrors.ErrValidation):
		return http.StatusBadRequest
	case errors.Is(kind, apperrors.ErrForbidden):
		return http.StatusForbidden
	case errors.Is(kind, apperrors.ErrUnauthorized):
		return http.StatusUnauthorized
	case errors.Is(kind, apperrors.ErrPrecondition):
		return http.StatusPreconditionRequired
	default:
		return http.StatusInternalServerError
	}
}

func limitBody(max int64) gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.Body != nil {
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, max)
		}
		c.Next()
	}
}

func bindJSON(c *gin.Context, dst any) bool {
	if err := c.ShouldBindJSON(dst); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			apiError(c, http.StatusRequestEntityTooLarge, "payload_too_large", "request body is too large")
			return false
		}
		apiError(c, http.StatusBadRequest, "invalid_body", "invalid JSON body")
		return false
	}
	return true
}
