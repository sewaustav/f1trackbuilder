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
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"testing"

	elevprovider "github.com/sewaustav/f1trackbuilder/backend/internal/elevation"
	elevsvc "github.com/sewaustav/f1trackbuilder/backend/internal/service/elevation"
)

type stubElevationProvider struct {
	elevations []float64
	cached     int
	err        error
}

func (stubElevationProvider) Name() string { return "test-provider" }

func (p stubElevationProvider) Elevations(
	context.Context,
	[]elevprovider.Point,
) ([]float64, int, error) {
	return p.elevations, p.cached, p.err
}

func elevationHandler(maxBatch int, provider elevsvc.Provider) *Handler {
	h, _ := newTestHandlerWithElevation(elevsvc.New(provider, maxBatch))
	return h
}

func decodeElevationError(t *testing.T, body []byte) (string, int) {
	t.Helper()
	var payload map[string]any
	if err := json.Unmarshal(body, &payload); err != nil {
		t.Fatalf("decode error payload %s: %v", body, err)
	}
	message, _ := payload["error"].(string)
	return message, len(payload)
}

func TestElevationBatchErrorsKeepLegacyShape(t *testing.T) {
	provider := stubElevationProvider{
		elevations: []float64{1},
		err:        errors.New("upstream unavailable"),
	}
	h := elevationHandler(2, provider)

	tests := []struct {
		name    string
		body    string
		status  int
		message string
	}{
		{"invalid json", `{`, http.StatusBadRequest, "invalid JSON body"},
		{"empty", `{"points":[]}`, http.StatusBadRequest, "points must not be empty"},
		{"too many", `{"points":[{"lat":1,"lon":2},{"lat":3,"lon":4},{"lat":5,"lon":6}]}`,
			http.StatusBadRequest, "too many points in one batch"},
		{"invalid coordinates", `{"points":[{"lat":91,"lon":2}]}`,
			http.StatusBadRequest, "invalid coordinates"},
		{"provider failure", `{"points":[{"lat":1,"lon":2}]}`,
			http.StatusBadGateway, "failed to load elevation data"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := performRequest(h, http.MethodPost, "/api/v1/elevation/batch", tt.body, "")
			if rec.Code != tt.status {
				t.Fatalf("status = %d, want %d: %s", rec.Code, tt.status, rec.Body.String())
			}
			message, fields := decodeElevationError(t, rec.Body.Bytes())
			if fields != 1 {
				t.Fatalf("error response has %d fields, want only error: %s", fields, rec.Body.String())
			}
			if message != tt.message {
				t.Fatalf("error = %q, want %q", message, tt.message)
			}
		})
	}
}

func TestElevationBatchSuccess(t *testing.T) {
	provider := stubElevationProvider{
		elevations: []float64{1.25, 2.5},
		cached:     1,
	}
	h := elevationHandler(2, provider)

	rec := performRequest(h, http.MethodPost, "/api/v1/elevation/batch",
		`{"points":[{"lat":1,"lon":2},{"lat":3,"lon":4}]}`, "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}

	var payload struct {
		Elevations []float64 `json:"elevations"`
		Provider   string    `json:"provider"`
		Cached     int       `json:"cached"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode success: %v", err)
	}
	if len(payload.Elevations) != 2 || payload.Elevations[1] != 2.5 {
		t.Fatalf("elevations = %v", payload.Elevations)
	}
	if payload.Provider != "test-provider" || payload.Cached != 1 {
		t.Fatalf("unexpected payload: %+v", payload)
	}
}
