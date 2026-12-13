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

// Package project implements project use cases, validation and concurrency
// rules. It knows nothing about HTTP or SQL.
package project

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"

	"github.com/sewaustav/f1trackbuilder/backend/internal/apperrors"
	"github.com/sewaustav/f1trackbuilder/backend/internal/model"
	"github.com/sewaustav/f1trackbuilder/backend/internal/repository"
)

const currentSchemaVersion = 1

type Service struct {
	repo repository.Store
}

func New(repo repository.Store) *Service {
	return &Service{repo: repo}
}

type SaveCommand struct {
	ActorID   uuid.UUID
	ProjectID uuid.UUID
	Name      string
	Data      json.RawMessage
	// ExpectedRevision is nil when If-Match is absent, 0 for create-only and
	// -1 for the wildcard value.
	ExpectedRevision *int
}

type SaveResult struct {
	Project model.Project
	Created bool
}

// Create implements POST /projects semantics: the project must not exist yet.
func (s *Service) Create(
	ctx context.Context,
	actorID, projectID uuid.UUID,
	name string,
	data json.RawMessage,
) (SaveResult, error) {
	createOnly := 0
	return s.save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             name,
		Data:             data,
		ExpectedRevision: &createOnly,
	}, true)
}

type ListResult struct {
	Projects []model.ProjectSummary
	Total    int
	Limit    int
	Offset   int
}

func (s *Service) Save(ctx context.Context, cmd SaveCommand) (SaveResult, error) {
	return s.save(ctx, cmd, false)
}

func (s *Service) save(
	ctx context.Context,
	cmd SaveCommand,
	createOnly bool,
) (SaveResult, error) {
	payload, err := normalizePayload(cmd.Name, cmd.Data)
	if err != nil {
		return SaveResult{}, err
	}

	var result SaveResult
	err = s.repo.WithTx(ctx, func(tx repository.Repos) error {
		existing, role, getErr := tx.Projects.GetProjectForUser(
			ctx, cmd.ProjectID, cmd.ActorID, true,
		)
		switch {
		case errors.Is(getErr, apperrors.ErrNotFound):
			if cmd.ExpectedRevision != nil && *cmd.ExpectedRevision != 0 {
				return projectNotFound()
			}
			created, createErr := tx.Projects.CreateProject(
				ctx, cmd.ActorID, cmd.ProjectID,
				payload.name, payload.data, payload.schemaVersion,
			)
			if errors.Is(createErr, apperrors.ErrConflict) {
				if createOnly {
					return createConflict()
				}
				return s.conflict(ctx, tx, cmd.ProjectID, cmd.ActorID)
			}
			if createErr != nil {
				return apperrors.From(createErr, "create_failed", "failed to create project")
			}
			if eventErr := tx.Projects.InsertProjectEvent(
				ctx, created.ID, cmd.ActorID, created.Revision, "create",
			); eventErr != nil {
				return apperrors.From(eventErr, "create_failed", "failed to create project")
			}
			result = SaveResult{Project: created, Created: true}
			return nil
		case getErr != nil:
			return apperrors.From(getErr, "load_failed", "failed to check project")
		}

		if createOnly {
			return createConflict()
		}
		if cmd.ExpectedRevision == nil {
			return apperrors.New(
				apperrors.ErrPrecondition,
				"precondition_required",
				"If-Match header is required to update an existing project",
			)
		}
		if *cmd.ExpectedRevision == 0 {
			return conflictError(existing)
		}
		if role != model.RoleOwner && role != model.RoleEditor {
			return projectNotFound()
		}
		if *cmd.ExpectedRevision >= 0 && existing.Revision != *cmd.ExpectedRevision {
			return conflictError(existing)
		}

		updated, updateErr := tx.Projects.UpdateProject(
			ctx, cmd.ProjectID, payload.name, payload.data, payload.schemaVersion,
		)
		if errors.Is(updateErr, apperrors.ErrNotFound) {
			return projectNotFound()
		}
		if updateErr != nil {
			return apperrors.From(updateErr, "update_failed", "failed to update project")
		}
		if eventErr := tx.Projects.InsertProjectEvent(
			ctx, updated.ID, cmd.ActorID, updated.Revision, "update",
		); eventErr != nil {
			return apperrors.From(eventErr, "update_failed", "failed to update project")
		}
		result = SaveResult{Project: updated}
		return nil
	})
	if err != nil {
		return SaveResult{}, err
	}
	return result, nil
}

func (s *Service) Get(ctx context.Context, actorID, projectID uuid.UUID) (model.Project, error) {
	project, _, err := s.repo.Repos().Projects.GetProjectForUser(ctx, projectID, actorID, false)
	if errors.Is(err, apperrors.ErrNotFound) {
		return model.Project{}, projectNotFound()
	}
	if err != nil {
		return model.Project{}, apperrors.From(err, "load_failed", "failed to load project")
	}
	return project, nil
}

func (s *Service) List(
	ctx context.Context,
	actorID uuid.UUID,
	limit, offset int,
) (ListResult, error) {
	limit, offset = normalizeLimitOffset(limit, offset)
	projects, total, err := s.repo.Repos().Projects.ListProjectSummaries(
		ctx, actorID, limit, offset,
	)
	if err != nil {
		return ListResult{}, apperrors.From(err, "list_failed", "failed to list projects")
	}
	return ListResult{
		Projects: projects,
		Total:    total,
		Limit:    limit,
		Offset:   offset,
	}, nil
}

func (s *Service) Delete(
	ctx context.Context,
	actorID, projectID uuid.UUID,
	expectedRevision int,
) error {
	return s.repo.WithTx(ctx, func(tx repository.Repos) error {
		// For deletion, lock first and then apply owner/revision policy.
		project, role, err := tx.Projects.GetProjectForUser(
			ctx, projectID, actorID, true,
		)
		if errors.Is(err, apperrors.ErrNotFound) {
			return projectNotFound()
		}
		if err != nil {
			return apperrors.From(err, "delete_failed", "failed to delete project")
		}
		if role != model.RoleOwner {
			return projectNotFound()
		}
		if expectedRevision >= 0 && project.Revision != expectedRevision {
			return conflictError(project)
		}
		if err := tx.Projects.DeleteProject(ctx, projectID); err != nil {
			if errors.Is(err, apperrors.ErrNotFound) {
				return projectNotFound()
			}
			return apperrors.From(err, "delete_failed", "failed to delete project")
		}
		return nil
	})
}

func (s *Service) conflict(
	ctx context.Context,
	tx repository.Repos,
	projectID, actorID uuid.UUID,
) error {
	current, _, err := tx.Projects.GetProjectForUser(ctx, projectID, actorID, false)
	if err != nil {
		return apperrors.New(apperrors.ErrConflict, "conflict", "project was modified")
	}
	return conflictError(current)
}

func conflictError(current model.Project) error {
	return apperrors.WithDetails(
		apperrors.ErrConflict,
		"conflict",
		"project was modified by another client",
		current,
	)
}

func createConflict() error {
	return apperrors.New(
		apperrors.ErrConflict,
		"conflict",
		"project with this id already exists",
	)
}

func projectNotFound() error {
	return apperrors.New(apperrors.ErrNotFound, "not_found", "project not found")
}

func normalizeLimitOffset(limit, offset int) (int, int) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	if offset < 0 {
		offset = 0
	}
	return limit, offset
}

type normalizedPayload struct {
	name          string
	data          json.RawMessage
	schemaVersion int
}

func normalizePayload(name string, data json.RawMessage) (normalizedPayload, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		name = "Untitled"
	}
	if len(name) > 200 {
		return normalizedPayload{}, apperrors.New(
			apperrors.ErrValidation, "invalid_project", "project name is too long",
		)
	}
	if len(data) == 0 || !json.Valid(data) {
		return normalizedPayload{}, apperrors.New(
			apperrors.ErrValidation, "invalid_project", "data must be valid JSON",
		)
	}

	var obj map[string]json.RawMessage
	if err := json.Unmarshal(data, &obj); err != nil || obj == nil {
		return normalizedPayload{}, apperrors.New(
			apperrors.ErrValidation, "invalid_project", "data must be a JSON object",
		)
	}

	var meta struct {
		SchemaVersion int `json:"schemaVersion"`
	}
	_ = json.Unmarshal(data, &meta)
	schemaVersion := meta.SchemaVersion
	if schemaVersion == 0 {
		schemaVersion = 1 // legacy clients that predate schemaVersion
	}
	if schemaVersion < 1 || schemaVersion > currentSchemaVersion {
		return normalizedPayload{}, apperrors.New(
			apperrors.ErrValidation,
			"invalid_project",
			fmt.Sprintf("unsupported schemaVersion %d", schemaVersion),
		)
	}

	if err := validateEditorSections(data); err != nil {
		return normalizedPayload{}, err
	}

	return normalizedPayload{
		name:          name,
		data:          data,
		schemaVersion: schemaVersion,
	}, nil
}

var validBarrierTypes = map[string]bool{
	"tire":   true,
	"wall":   true,
	"tecpro": true,
}

const (
	minBarrierPoints   = 2
	minTracksidePoints = 3
)

var validTracksideKinds = map[string]bool{
	"stand":            true,
	"generalAdmission": true,
	"pitBuilding":      true,
	"teamBuilding":     true,
	"mediaCenter":      true,
	"serviceBuilding":  true,
}

func validLatLon(lat, lon *float64) bool {
	if lat == nil || lon == nil {
		return false
	}
	return *lat >= -90 && *lat <= 90 && *lon >= -180 && *lon <= 180
}

func validPoints(points []model.LatLon, min int) bool {
	if len(points) < min {
		return false
	}
	for i := range points {
		if !validLatLon(points[i].Lat, points[i].Lon) {
			return false
		}
	}
	return true
}

// validateEditorSections accepts the optional editor-content sections that the
// backend stores inside the project payload (the GeoJSON container saved as
// f1tb.project): barrier lines, trackside infrastructure and manual corner
// markers placed anywhere on the map. Sections are additive and optional;
// schemaVersion stays untouched because unknown optional keys do not break
// existing clients.
func validateEditorSections(data json.RawMessage) error {
	var editor struct {
		Barriers  []model.Barrier         `json:"barriers"`
		Trackside []model.TracksideObject `json:"trackside"`
		Corners   []model.CornerMarker    `json:"corners"`
	}
	if err := json.Unmarshal(data, &editor); err != nil {
		return apperrors.New(apperrors.ErrValidation, "invalid_project", "data must be a JSON object")
	}

	for i := range editor.Barriers {
		barrier := &editor.Barriers[i]
		if barrier.ID == "" || barrier.Type == "" || !validBarrierTypes[barrier.Type] ||
			!validPoints(barrier.Points, minBarrierPoints) {
			return apperrors.New(
				apperrors.ErrValidation, "invalid_barrier", "invalid barrier entry",
			)
		}
	}
	for i := range editor.Trackside {
		object := &editor.Trackside[i]
		if object.ID == "" || !validTracksideKinds[object.Kind] ||
			!validPoints(object.Points, minTracksidePoints) || object.Capacity < 0 {
			return apperrors.New(
				apperrors.ErrValidation, "invalid_trackside", "invalid trackside object",
			)
		}
	}
	for i := range editor.Corners {
		corner := &editor.Corners[i]
		if corner.ID == "" || strings.TrimSpace(corner.Number) == "" ||
			!validLatLon(corner.Lat, corner.Lon) {
			return apperrors.New(
				apperrors.ErrValidation, "invalid_corner", "invalid corner marker",
			)
		}
	}
	return nil
}
