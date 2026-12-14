// Package elevation implements the batch elevation use case and its limits.
package elevation

import (
	"context"
	"math"

	"github.com/sewaustav/f1trackbuilder/backend/internal/apperrors"
	elevprovider "github.com/sewaustav/f1trackbuilder/backend/internal/elevation"
)

type Provider interface {
	Name() string
	Elevations(ctx context.Context, points []elevprovider.Point) ([]float64, int, error)
}

type Service struct {
	provider Provider
	maxBatch int
}

func New(provider Provider, maxBatch int) *Service {
	if maxBatch <= 0 {
		maxBatch = 512
	}
	return &Service{provider: provider, maxBatch: maxBatch}
}

type Result struct {
	Elevations []float64
	Provider   string
	Cached     int
}

func (s *Service) Batch(ctx context.Context, points []elevprovider.Point) (Result, error) {
	if len(points) == 0 {
		return Result{}, apperrors.New(
			apperrors.ErrValidation, "invalid_points", "points must not be empty",
		)
	}
	if len(points) > s.maxBatch {
		return Result{}, apperrors.New(
			apperrors.ErrValidation, "invalid_points", "too many points in one batch",
		)
	}
	for _, point := range points {
		if math.IsNaN(point.Lat) || math.IsNaN(point.Lon) ||
			math.Abs(point.Lat) > 90 || math.Abs(point.Lon) > 180 {
			return Result{}, apperrors.New(
				apperrors.ErrValidation, "invalid_points", "invalid coordinates",
			)
		}
	}

	elevations, cached, err := s.provider.Elevations(ctx, points)
	if err != nil {
		return Result{}, apperrors.From(err, "elevation_failed", "failed to load elevation data")
	}
	return Result{
		Elevations: elevations,
		Provider:   s.provider.Name(),
		Cached:     cached,
	}, nil
}
