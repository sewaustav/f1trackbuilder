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

package project

import (
	"context"
	"encoding/json"
	"errors"
	"testing"

	"github.com/google/uuid"

	"github.com/sewaustav/f1trackbuilder/backend/internal/apperrors"
	"github.com/sewaustav/f1trackbuilder/backend/internal/model"
	"github.com/sewaustav/f1trackbuilder/backend/internal/repository/memory"
)

func newTestService(t *testing.T) (*Service, uuid.UUID) {
	t.Helper()
	store := memory.New()
	user, err := store.Repos().Users.CreateUser(context.Background(), "owner@example.com", "Owner")
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	return New(store), user.ID
}

func TestServiceCreateUpdateAndList(t *testing.T) {
	ctx := context.Background()
	service, actorID := newTestService(t)
	projectID := uuid.New()
	data := json.RawMessage(`{"schemaVersion":1,"closed":true,"points":[{},{}]}`)

	created, err := service.Create(ctx, actorID, projectID, "  First circuit  ", data)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if !created.Created || created.Project.ID != projectID {
		t.Fatalf("unexpected create result: %+v", created)
	}
	if created.Project.Name != "First circuit" || created.Project.Revision != 1 {
		t.Fatalf("unexpected project: %+v", created.Project)
	}

	revision := 1
	updated, err := service.Save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             "Updated",
		Data:             json.RawMessage(`{"schemaVersion":1,"points":[]}`),
		ExpectedRevision: &revision,
	})
	if err != nil {
		t.Fatalf("update: %v", err)
	}
	if updated.Created || updated.Project.Revision != 2 {
		t.Fatalf("unexpected update result: %+v", updated)
	}

	list, err := service.List(ctx, actorID, 10, 0)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if list.Total != 1 || len(list.Projects) != 1 {
		t.Fatalf("unexpected list: %+v", list)
	}
	if list.Projects[0].Points != 0 || list.Projects[0].Revision != 2 {
		t.Fatalf("unexpected summary: %+v", list.Projects[0])
	}
}

func TestServiceConcurrencyAndPolicy(t *testing.T) {
	ctx := context.Background()
	service, actorID := newTestService(t)
	projectID := uuid.New()

	created, err := service.Create(ctx, actorID, projectID, "Circuit",
		json.RawMessage(`{"schemaVersion":1,"points":[]}`))
	if err != nil {
		t.Fatalf("create: %v", err)
	}

	if _, err := service.Create(ctx, actorID, projectID, "Duplicate",
		json.RawMessage(`{"points":[]}`)); !errors.Is(err, apperrors.ErrConflict) {
		t.Fatalf("duplicate create error = %v, want ErrConflict", err)
	}

	if _, err := service.Save(ctx, SaveCommand{
		ActorID:   actorID,
		ProjectID: projectID,
		Name:      "No condition",
		Data:      json.RawMessage(`{"points":[]}`),
	}); !errors.Is(err, apperrors.ErrPrecondition) {
		t.Fatalf("missing If-Match error = %v, want ErrPrecondition", err)
	}

	stale := created.Project.Revision - 1
	_, err = service.Save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             "Stale",
		Data:             json.RawMessage(`{"points":[]}`),
		ExpectedRevision: &stale,
	})
	if !errors.Is(err, apperrors.ErrConflict) {
		t.Fatalf("stale update error = %v, want ErrConflict", err)
	}
	var appErr *apperrors.Error
	if !errors.As(err, &appErr) {
		t.Fatalf("error is not apperrors.Error: %T", err)
	}
	current, ok := appErr.Details.(model.Project)
	if !ok || current.Revision != created.Project.Revision {
		t.Fatalf("conflict details = %#v", appErr.Details)
	}

	if _, err := service.Save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             "Bad schema",
		Data:             json.RawMessage(`{"schemaVersion":99}`),
		ExpectedRevision: &created.Project.Revision,
	}); !errors.Is(err, apperrors.ErrValidation) {
		t.Fatalf("schema validation error = %v, want ErrValidation", err)
	}

	if err := service.Delete(ctx, actorID, projectID, created.Project.Revision-1); !errors.Is(err, apperrors.ErrConflict) {
		t.Fatalf("stale delete error = %v, want ErrConflict", err)
	}
	if err := service.Delete(ctx, actorID, projectID, created.Project.Revision); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if _, err := service.Get(ctx, actorID, projectID); !errors.Is(err, apperrors.ErrNotFound) {
		t.Fatalf("get after delete error = %v, want ErrNotFound", err)
	}
}

func TestServiceSaveAcceptsTracksideBarriersAndRejectsInvalid(t *testing.T) {
	ctx := context.Background()
	service, actorID := newTestService(t)
	projectID := uuid.New()

	created, err := service.Create(ctx, actorID, projectID, "Infrastructure",
		json.RawMessage(`{"schemaVersion":1,"points":[]}`))
	if err != nil {
		t.Fatalf("create: %v", err)
	}

	valid := json.RawMessage(`{
		"schemaVersion":1,
		"points":[],
		"barriers":[{"id":"barrier-1","type":"tecpro","points":[{"lat":47.578,"lon":19.04},{"lat":47.5781,"lon":19.0405}]}],
		"trackside":[
			{"id":"stand-1","kind":"stand","capacity":3000,"points":[{"lat":47.579,"lon":19.041},{"lat":47.5791,"lon":19.0415},{"lat":47.5792,"lon":19.042}]},
			{"id":"pit-1","kind":"pitBuilding","points":[{"lat":47.58,"lon":19.042},{"lat":47.5801,"lon":19.0425},{"lat":47.5802,"lon":19.043}]}
		]
	}`)
	updated, err := service.Save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             "Infrastructure",
		Data:             valid,
		ExpectedRevision: &created.Project.Revision,
	})
	if err != nil {
		t.Fatalf("save with barriers and trackside: %v", err)
	}
	if updated.Project.Revision != created.Project.Revision+1 {
		t.Fatalf("revision = %d, want %d", updated.Project.Revision, created.Project.Revision+1)
	}

	longBarrier := json.RawMessage(`{
		"schemaVersion":1,
		"points":[],
		"barriers":[{"id":"barrier-1","type":"tecpro","points":[{"lat":47.578,"lon":19.04},{"lat":47.5781,"lon":19.0405},{"lat":47.5782,"lon":19.041},{"lat":47.5783,"lon":19.0415}]}],
		"trackside":[{"id":"stand-1","kind":"stand","capacity":3000,"points":[{"lat":47.579,"lon":19.041},{"lat":47.5791,"lon":19.0415},{"lat":47.5792,"lon":19.042},{"lat":47.5793,"lon":19.0425}]}]
	}`)
	longSaved, err := service.Save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             "Infrastructure long",
		Data:             longBarrier,
		ExpectedRevision: &updated.Project.Revision,
	})
	if err != nil {
		t.Fatalf("save with long barrier chain and multi-vertex trackside: %v", err)
	}

	savedLong, err := service.Save(ctx, SaveCommand{
		ActorID:   actorID,
		ProjectID: projectID,
		Name:      "Manual corners",
		Data: json.RawMessage(`{
			"schemaVersion":1,
			"points":[],
			"corners":[
				{"id":"corner-1","lat":47.578,"lon":19.04,"number":"1","name":"First"},
				{"id":"corner-3a","lat":47.579,"lon":19.041,"number":"3a"}
			]
		}`),
		ExpectedRevision: &longSaved.Project.Revision,
	})
	if err != nil {
		t.Fatalf("save with manual corners: %v", err)
	}

	badCorner := json.RawMessage(`{"schemaVersion":1,"corners":[{"id":"corner-1","lat":47.578,"lon":19.04,"number":"  "}]}`)
	if _, err := service.Save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             "Bad corner",
		Data:             badCorner,
		ExpectedRevision: &savedLong.Project.Revision,
	}); !errors.Is(err, apperrors.ErrValidation) {
		t.Fatalf("empty corner number error = %v, want ErrValidation", err)
	}

	missingCornerCoords := json.RawMessage(`{"schemaVersion":1,"corners":[{"id":"corner-1","number":"2"}]}`)
	if _, err := service.Save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             "Corner without coordinates",
		Data:             missingCornerCoords,
		ExpectedRevision: &savedLong.Project.Revision,
	}); !errors.Is(err, apperrors.ErrValidation) {
		t.Fatalf("corner without coordinates error = %v, want ErrValidation", err)
	}

	badBarrier := json.RawMessage(`{"schemaVersion":1,"barriers":[{"id":"barrier-1","type":"mystery","points":[{"lat":47.578,"lon":19.04},{"lat":47.5781,"lon":19.0405}]}]}`)
	if _, err := service.Save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             "Bad barrier",
		Data:             badBarrier,
		ExpectedRevision: &updated.Project.Revision,
	}); !errors.Is(err, apperrors.ErrValidation) {
		t.Fatalf("invalid barrier error = %v, want ErrValidation", err)
	}

	shortBarrier := json.RawMessage(`{"schemaVersion":1,"barriers":[{"id":"barrier-1","type":"wall","points":[{"lat":47.578,"lon":19.04}]}]}`)
	if _, err := service.Save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             "Short barrier",
		Data:             shortBarrier,
		ExpectedRevision: &updated.Project.Revision,
	}); !errors.Is(err, apperrors.ErrValidation) {
		t.Fatalf("single-point barrier error = %v, want ErrValidation", err)
	}

	badTrackside := json.RawMessage(`{"schemaVersion":1,"trackside":[{"id":"post-1","kind":"","points":[{"lat":47.578,"lon":19.04},{"lat":47.5781,"lon":19.0405},{"lat":47.5782,"lon":19.041}]}]}`)
	if _, err := service.Save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             "Bad trackside",
		Data:             badTrackside,
		ExpectedRevision: &updated.Project.Revision,
	}); !errors.Is(err, apperrors.ErrValidation) {
		t.Fatalf("invalid trackside error = %v, want ErrValidation", err)
	}

	legacyTrackside := json.RawMessage(`{"schemaVersion":1,"trackside":[{"id":"stand-1","kind":"stand","lat":47.579,"lon":19.041,"capacity":3000}]}`)
	if _, err := service.Save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             "Legacy trackside",
		Data:             legacyTrackside,
		ExpectedRevision: &updated.Project.Revision,
	}); !errors.Is(err, apperrors.ErrValidation) {
		t.Fatalf("point-format trackside error = %v, want ErrValidation", err)
	}

	badBuilding := json.RawMessage(`{"schemaVersion":1,"trackside":[{"id":"pit-1","kind":"pitBuilding","points":[{"lat":47.58,"lon":19.042},{"lat":47.5801,"lon":19.0425}]}]}`)
	if _, err := service.Save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             "Bad building",
		Data:             badBuilding,
		ExpectedRevision: &updated.Project.Revision,
	}); !errors.Is(err, apperrors.ErrValidation) {
		t.Fatalf("two-point building error = %v, want ErrValidation", err)
	}

	missingCoords := json.RawMessage(`{"schemaVersion":1,"barriers":[{"id":"barrier-1","type":"wall","s":12.5}]}`)
	if _, err := service.Save(ctx, SaveCommand{
		ActorID:          actorID,
		ProjectID:        projectID,
		Name:             "Legacy barrier",
		Data:             missingCoords,
		ExpectedRevision: &updated.Project.Revision,
	}); !errors.Is(err, apperrors.ErrValidation) {
		t.Fatalf("barrier without coordinates error = %v, want ErrValidation", err)
	}
}
