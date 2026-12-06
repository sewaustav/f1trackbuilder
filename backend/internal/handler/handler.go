package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/sewaustav/f1trackbuilder/backend/internal/auth"
	"github.com/sewaustav/f1trackbuilder/backend/internal/elevation"
	"github.com/sewaustav/f1trackbuilder/backend/internal/store"
)

const maxRequestBodyBytes = 4 << 20

// ProjectStore is the project persistence used by HTTP handlers.
type ProjectStore interface {
	Ping(ctx context.Context) error
	CreateProject(ctx context.Context, ownerID, id uuid.UUID, name string, data json.RawMessage, schemaVersion int) (store.Project, error)
	GetProjectForUser(ctx context.Context, id, userID uuid.UUID) (store.Project, error)
	ListProjectSummaries(ctx context.Context, userID uuid.UUID, limit, offset int) ([]store.ProjectSummary, int, error)
	UpdateProject(ctx context.Context, id, actorID uuid.UUID, expectedRevision int, name string, data json.RawMessage, schemaVersion int) (store.Project, error)
	DeleteProject(ctx context.Context, id, actorID uuid.UUID, expectedRevision int) error
}

// UserStore is the identity/session persistence used by HTTP handlers.
type UserStore interface {
	CreateUserWithPassword(ctx context.Context, email, displayName, secretHash string) (store.User, error)
	GetPasswordCredential(ctx context.Context, email string) (store.Credential, error)
	GetOrCreateOAuthUser(ctx context.Context, provider, subject, email, displayName string) (store.User, error)
	GetUser(ctx context.Context, id uuid.UUID) (store.User, error)
	CreateSession(ctx context.Context, tokenHash string, userID uuid.UUID, expiresAt time.Time) error
	GetSessionUser(ctx context.Context, tokenHash string) (store.User, error)
	TouchSession(ctx context.Context, tokenHash string) error
	DeleteSession(ctx context.Context, tokenHash string) error
	DeleteExpiredSessions(ctx context.Context) error
}

// Store combines the persistence interfaces used by HTTP handlers. Keeping it
// as an interface allows handler tests without a live PostgreSQL instance.
type Store interface {
	ProjectStore
	UserStore
}

// ElevationProvider is the elevation lookup used by the batch handler.
type ElevationProvider interface {
	Name() string
	Elevations(ctx context.Context, points []elevation.Point) ([]float64, int, error)
}

type Options struct {
	ElevationMaxBatch int
	SessionTTL        time.Duration
	BcryptCost        int
	AllowRegistration bool
	OAuth             *auth.OAuthRegistry
	FrontendURL       string
	SecureCookies     bool
}

type Handler struct {
	store             Store
	elevation         ElevationProvider
	maxBatchSize      int
	sessionTTL        time.Duration
	bcryptCost        int
	allowRegistration bool
	oauth             *auth.OAuthRegistry
	frontendURL       string
	secureCookies     bool
	startedAt         time.Time
}

func New(st Store, elev ElevationProvider, opts Options) *Handler {
	if opts.SessionTTL <= 0 {
		opts.SessionTTL = 30 * 24 * time.Hour
	}
	if opts.OAuth == nil {
		opts.OAuth = auth.NewOAuthRegistry(nil)
	}
	if opts.FrontendURL == "" {
		opts.FrontendURL = "http://localhost:5173"
	}
	return &Handler{
		store:             st,
		elevation:         elev,
		maxBatchSize:      opts.ElevationMaxBatch,
		sessionTTL:        opts.SessionTTL,
		bcryptCost:        opts.BcryptCost,
		allowRegistration: opts.AllowRegistration,
		oauth:             opts.OAuth,
		frontendURL:       opts.FrontendURL,
		secureCookies:     opts.SecureCookies,
		startedAt:         time.Now(),
	}
}

func (h *Handler) Router(corsOrigins []string) *gin.Engine {
	r := gin.New()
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
	api.GET("/health", h.health)

	authRoutes := api.Group("/auth")
	authRoutes.POST("/register", h.register)
	authRoutes.POST("/login", h.login)
	authRoutes.POST("/logout", h.requireAuth, h.logout)
	authRoutes.GET("/me", h.requireAuth, h.me)
	authRoutes.GET("/oauth/providers", h.oauthProviders)
	authRoutes.GET("/oauth/:provider/start", h.oauthStart)
	authRoutes.GET("/oauth/:provider/callback", h.oauthCallback)

	projects := api.Group("/projects")
	projects.Use(h.requireAuth)
	projects.POST("", h.createProject)
	projects.GET("", h.listProjects)
	projects.GET("/:id", h.getProject)
	projects.PUT("/:id", h.putProject)
	projects.DELETE("/:id", h.deleteProject)

	api.POST("/elevation/batch", h.batchElevation)

	return r
}

func apiError(c *gin.Context, status int, code, message string) {
	c.JSON(status, gin.H{"error": code, "message": message})
}

func limitBody(max int64) gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.Body != nil {
			c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, max)
		}
		c.Next()
	}
}

// bindJSON writes a consistent error response and reports whether decoding
// succeeded.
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

func (h *Handler) health(c *gin.Context) {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Second)
	defer cancel()

	if err := h.store.Ping(ctx); err != nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{
			"status":   "unavailable",
			"database": "down",
			"uptime":   time.Since(h.startedAt).String(),
		})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"status":   "ok",
		"database": "up",
		"uptime":   time.Since(h.startedAt).String(),
	})
}
