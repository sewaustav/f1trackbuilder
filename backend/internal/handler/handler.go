package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"

	"github.com/sewaustav/f1trackbuilder/backend/internal/elevation"
	"github.com/sewaustav/f1trackbuilder/backend/internal/store"
)

// ProjectStore is the subset of the database used by HTTP handlers. Keeping it
// as an interface allows handler tests without a live PostgreSQL instance.
type ProjectStore interface {
	Ping(ctx context.Context) error
	CreateProject(ctx context.Context, name string, data json.RawMessage) (store.Project, error)
	ListProjects(ctx context.Context, limit, offset int) ([]store.Project, error)
	GetProject(ctx context.Context, id uuid.UUID) (store.Project, error)
	UpdateProject(ctx context.Context, id uuid.UUID, name string, data json.RawMessage) (store.Project, error)
	DeleteProject(ctx context.Context, id uuid.UUID) error
}

// ElevationProvider is the elevation lookup used by the batch handler.
type ElevationProvider interface {
	Name() string
	Elevations(ctx context.Context, points []elevation.Point) ([]float64, int, error)
}

type Handler struct {
	store        ProjectStore
	elevation    ElevationProvider
	maxBatchSize int
	startedAt    time.Time
}

func New(st ProjectStore, elev ElevationProvider, maxBatchSize int) *Handler {
	return &Handler{
		store:        st,
		elevation:    elev,
		maxBatchSize: maxBatchSize,
		startedAt:    time.Now(),
	}
}

func (h *Handler) Router(corsOrigins []string) *gin.Engine {
	r := gin.New()
	r.Use(gin.Logger(), gin.Recovery())
	r.Use(cors.New(cors.Config{
		AllowOrigins:     corsOrigins,
		AllowMethods:     []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowHeaders:     []string{"Origin", "Content-Type", "Authorization"},
		ExposeHeaders:    []string{"Content-Length"},
		AllowCredentials: false,
		MaxAge:           12 * time.Hour,
	}))

	api := r.Group("/api/v1")
	api.GET("/health", h.health)

	projects := api.Group("/projects")
	projects.POST("", h.createProject)
	projects.GET("", h.listProjects)
	projects.GET("/:id", h.getProject)
	projects.PUT("/:id", h.updateProject)
	projects.DELETE("/:id", h.deleteProject)

	api.POST("/elevation/batch", h.batchElevation)

	r.NoRoute(func(c *gin.Context) {
		c.JSON(http.StatusNotFound, gin.H{"error": "route not found"})
	})
	return r
}
