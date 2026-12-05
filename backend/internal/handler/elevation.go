package handler

import (
	"math"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/sewaustav/f1trackbuilder/backend/internal/elevation"
)

type elevationRequest struct {
	Points []elevation.Point `json:"points"`
}

type elevationResponse struct {
	Elevations []float64 `json:"elevations"`
	Provider   string    `json:"provider"`
	Cached     int       `json:"cached"`
}

func (h *Handler) batchElevation(c *gin.Context) {
	var req elevationRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON body"})
		return
	}
	if len(req.Points) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "points must not be empty"})
		return
	}
	if len(req.Points) > h.maxBatchSize {
		c.JSON(http.StatusBadRequest, gin.H{"error": "too many points in one batch"})
		return
	}
	for _, p := range req.Points {
		if math.IsNaN(p.Lat) || math.IsNaN(p.Lon) || math.Abs(p.Lat) > 90 || math.Abs(p.Lon) > 180 {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid coordinates"})
			return
		}
	}

	elevations, cached, err := h.elevation.Elevations(c.Request.Context(), req.Points)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "failed to load elevation data"})
		return
	}

	c.JSON(http.StatusOK, elevationResponse{
		Elevations: elevations,
		Provider:   h.elevation.Name(),
		Cached:     cached,
	})
}
