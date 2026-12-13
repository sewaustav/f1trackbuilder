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
