package httpapi

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"github.com/sewaustav/f1trackbuilder/backend/internal/apperrors"
	elevprovider "github.com/sewaustav/f1trackbuilder/backend/internal/elevation"
)

type elevationRequest struct {
	Points []elevprovider.Point `json:"points"`
}

type elevationResponse struct {
	Elevations []float64 `json:"elevations"`
	Provider   string    `json:"provider"`
	Cached     int       `json:"cached"`
}

func (h *Handler) batchElevation(c *gin.Context) {
	var req elevationRequest
	// This endpoint predates the shared JSON error envelope; keep its public
	// error shape stable for existing clients.
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid JSON body"})
		return
	}

	result, err := h.elevation.Batch(c.Request.Context(), req.Points)
	if err != nil {
		writeElevationError(c, err)
		return
	}

	c.JSON(http.StatusOK, elevationResponse{
		Elevations: result.Elevations,
		Provider:   result.Provider,
		Cached:     result.Cached,
	})
}

func writeElevationError(c *gin.Context, err error) {
	var appErr *apperrors.Error
	if errors.As(err, &appErr) && errors.Is(err, apperrors.ErrValidation) {
		c.JSON(http.StatusBadRequest, gin.H{"error": appErr.Message})
		return
	}
	c.JSON(http.StatusBadGateway, gin.H{"error": "failed to load elevation data"})
}
