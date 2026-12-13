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

package postgres

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sewaustav/f1trackbuilder/backend/internal/apperrors"
	dbpkg "github.com/sewaustav/f1trackbuilder/backend/internal/postgres"
	"github.com/sewaustav/f1trackbuilder/backend/internal/repository"
)

// Postgres JSONB rewrites JSON (key order, whitespace), so compare semantics
// instead of raw bytes.
func assertJSONEqual(t *testing.T, got json.RawMessage, want string) {
	t.Helper()
	var gotValue, wantValue any
	if err := json.Unmarshal(got, &gotValue); err != nil {
		t.Fatalf("decode got JSON %s: %v", got, err)
	}
	if err := json.Unmarshal([]byte(want), &wantValue); err != nil {
		t.Fatalf("decode want JSON %s: %v", want, err)
	}
	if !reflect.DeepEqual(gotValue, wantValue) {
		t.Fatalf("data = %s, want %s", got, want)
	}
}

// TestAuthAndProjectsIntegration runs only when TEST_DATABASE_URL is provided.
func TestAuthAndProjectsIntegration(t *testing.T) {
	databaseURL := os.Getenv("TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	pool, err := dbpkg.Connect(ctx, databaseURL)
	if err != nil {
		t.Fatalf("connect database: %v", err)
	}
	defer pool.Close()
	if err := dbpkg.Migrate(ctx, pool); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	repo := New(pool)
	suffix := time.Now().UnixNano()
	email := fmt.Sprintf("integration-%d@example.com", suffix)

	var userID uuid.UUID
	err = repo.WithTx(ctx, func(tx repository.Repos) error {
		created, createErr := tx.Users.CreateUser(ctx, email, "Integration")
		if createErr != nil {
			return createErr
		}
		if identityErr := tx.Users.CreatePasswordIdentity(
			ctx, created.ID, email, "hash",
		); identityErr != nil {
			return identityErr
		}
		userID = created.ID
		return nil
	})
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	defer func() { _, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, userID) }()

	if _, err := repo.Repos().Users.CreateUser(ctx, email, "Duplicate"); !errors.Is(err, apperrors.ErrConflict) {
		t.Fatalf("duplicate user error = %v, want ErrConflict", err)
	}

	credential, err := repo.Repos().Users.GetPasswordCredential(ctx, email)
	if err != nil {
		t.Fatalf("get credential: %v", err)
	}
	if credential.User.ID != userID || credential.SecretHash != "hash" {
		t.Fatalf("unexpected credential: %+v", credential)
	}

	refreshTokenHash := fmt.Sprintf("refresh-%d", suffix)
	accessTokenHash := fmt.Sprintf("access-%d", suffix)
	if err := repo.Repos().Sessions.CreateSession(
		ctx,
		refreshTokenHash,
		accessTokenHash,
		userID,
		time.Now().Add(24*time.Hour),
		time.Now().Add(time.Hour),
	); err != nil {
		t.Fatalf("create session: %v", err)
	}
	sessionUser, err := repo.Repos().Sessions.GetSessionUserByAccessToken(ctx, accessTokenHash)
	if err != nil {
		t.Fatalf("get session user: %v", err)
	}
	if sessionUser.ID != userID {
		t.Fatalf("session user = %s, want %s", sessionUser.ID, userID)
	}

	rotatedAccessHash := fmt.Sprintf("rotated-%d", suffix)
	rotatedUser, err := repo.Repos().Sessions.RotateAccessToken(
		ctx,
		refreshTokenHash,
		rotatedAccessHash,
		time.Now().Add(24*time.Hour),
		time.Now().Add(time.Hour),
	)
	if err != nil {
		t.Fatalf("rotate access token: %v", err)
	}
	if rotatedUser.ID != userID {
		t.Fatalf("rotated user = %s, want %s", rotatedUser.ID, userID)
	}
	if _, err := repo.Repos().Sessions.GetSessionUserByAccessToken(ctx, accessTokenHash); !errors.Is(err, apperrors.ErrNotFound) {
		t.Fatalf("old access token error = %v, want ErrNotFound", err)
	}
	if err := repo.Repos().Sessions.DeleteSessionByRefreshToken(ctx, refreshTokenHash); err != nil {
		t.Fatalf("delete session: %v", err)
	}
	if _, err := repo.Repos().Sessions.GetSessionUserByAccessToken(ctx, rotatedAccessHash); !errors.Is(err, apperrors.ErrNotFound) {
		t.Fatalf("get deleted session error = %v, want ErrNotFound", err)
	}

	otherEmail := fmt.Sprintf("other-%d@example.com", suffix)
	var otherID uuid.UUID
	err = repo.WithTx(ctx, func(tx repository.Repos) error {
		created, createErr := tx.Users.CreateUser(ctx, otherEmail, "Other")
		if createErr != nil {
			return createErr
		}
		if identityErr := tx.Users.CreatePasswordIdentity(
			ctx, created.ID, otherEmail, "hash",
		); identityErr != nil {
			return identityErr
		}
		otherID = created.ID
		return nil
	})
	if err != nil {
		t.Fatalf("create other user: %v", err)
	}
	defer func() { _, _ = pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, otherID) }()

	projectID := uuid.New()
	var createdProjectID uuid.UUID
	err = repo.WithTx(ctx, func(tx repository.Repos) error {
		project, createErr := tx.Projects.CreateProject(
			ctx, userID, projectID, "Integration",
			json.RawMessage(`{"schemaVersion":1,"closed":true,"points":[{},{}]}`), 1,
		)
		if createErr != nil {
			return createErr
		}
		if eventErr := tx.Projects.InsertProjectEvent(
			ctx, project.ID, userID, project.Revision, "create",
		); eventErr != nil {
			return eventErr
		}
		createdProjectID = project.ID
		return nil
	})
	if err != nil {
		t.Fatalf("create project: %v", err)
	}
	if createdProjectID != projectID {
		t.Fatalf("created project = %s, want %s", createdProjectID, projectID)
	}

	loaded, role, err := repo.Repos().Projects.GetProjectForUser(ctx, projectID, userID, false)
	if err != nil {
		t.Fatalf("get project: %v", err)
	}
	if role != "owner" {
		t.Fatalf("role = %q, want owner", role)
	}
	if loaded.Revision != 1 || loaded.SchemaVersion != 1 {
		t.Fatalf("unexpected project: %+v", loaded)
	}
	assertJSONEqual(t, loaded.Data, `{"schemaVersion":1,"closed":true,"points":[{},{}]}`)

	if _, _, err := repo.Repos().Projects.GetProjectForUser(ctx, projectID, otherID, false); !errors.Is(err, apperrors.ErrNotFound) {
		t.Fatalf("other user get error = %v, want ErrNotFound", err)
	}

	if _, err := repo.Repos().Projects.CreateProject(
		ctx, userID, projectID, "Duplicate", json.RawMessage(`{}`), 1,
	); !errors.Is(err, apperrors.ErrConflict) {
		t.Fatalf("duplicate project error = %v, want ErrConflict", err)
	}

	// Membership is the foundation for shared editing.
	if _, err := pool.Exec(ctx, `
		INSERT INTO project_members (project_id, user_id, role)
		VALUES ($1, $2, 'editor')
	`, projectID, otherID); err != nil {
		t.Fatalf("add member: %v", err)
	}
	if _, role, err := repo.Repos().Projects.GetProjectForUser(ctx, projectID, otherID, false); err != nil || role != "editor" {
		t.Fatalf("member role = %q err=%v, want editor", role, err)
	}

	summaries, total, err := repo.Repos().Projects.ListProjectSummaries(ctx, userID, 50, 0)
	if err != nil {
		t.Fatalf("list summaries: %v", err)
	}
	if total < 1 {
		t.Fatalf("total = %d, want at least 1", total)
	}
	found := false
	for _, summary := range summaries {
		if summary.ID == projectID {
			found = true
			if summary.Points != 2 || !summary.Closed || summary.Revision != 1 {
				t.Fatalf("unexpected summary: %+v", summary)
			}
		}
	}
	if !found {
		t.Fatalf("project %s not found in summaries", projectID)
	}

	var updatedRevision int
	err = repo.WithTx(ctx, func(tx repository.Repos) error {
		current, ownerRole, getErr := tx.Projects.GetProjectForUser(
			ctx, projectID, userID, true,
		)
		if getErr != nil {
			return getErr
		}
		if ownerRole != "owner" {
			return fmt.Errorf("unexpected role %q", ownerRole)
		}
		updated, updateErr := tx.Projects.UpdateProject(
			ctx, projectID, "Updated",
			json.RawMessage(`{"schemaVersion":1,"closed":false,"points":[]}`), 1,
		)
		if updateErr != nil {
			return updateErr
		}
		if updated.Revision != current.Revision+1 || updated.Name != "Updated" {
			return fmt.Errorf("unexpected update: %+v", updated)
		}
		if eventErr := tx.Projects.InsertProjectEvent(
			ctx, projectID, userID, updated.Revision, "update",
		); eventErr != nil {
			return eventErr
		}
		updatedRevision = updated.Revision
		return nil
	})
	if err != nil {
		t.Fatalf("update project: %v", err)
	}
	if updatedRevision != 2 {
		t.Fatalf("revision = %d, want 2", updatedRevision)
	}

	// WithTx must roll back all work when the callback fails.
	rollbackID := uuid.New()
	rollbackErr := errors.New("rollback")
	err = repo.WithTx(ctx, func(tx repository.Repos) error {
		if _, createErr := tx.Projects.CreateProject(
			ctx, userID, rollbackID, "Rollback", json.RawMessage(`{}`), 1,
		); createErr != nil {
			return createErr
		}
		return rollbackErr
	})
	if !errors.Is(err, rollbackErr) {
		t.Fatalf("rollback error = %v, want %v", err, rollbackErr)
	}
	if _, _, err := repo.Repos().Projects.GetProjectForUser(ctx, rollbackID, userID, false); !errors.Is(err, apperrors.ErrNotFound) {
		t.Fatalf("rolled-back project error = %v, want ErrNotFound", err)
	}

	// OAuth identities link to the same user when the verified email matches.
	if err := repo.Repos().Users.CreateIdentity(
		ctx, userID, "google", "google-subject", email,
	); err != nil {
		t.Fatalf("link oauth identity: %v", err)
	}
	linked, err := repo.Repos().Users.GetUserByProviderSubject(ctx, "google", "google-subject")
	if err != nil {
		t.Fatalf("resolve oauth identity: %v", err)
	}
	if linked.ID != userID {
		t.Fatalf("linked user = %s, want %s", linked.ID, userID)
	}

	if err := repo.Repos().Projects.DeleteProject(ctx, projectID); err != nil {
		t.Fatalf("delete project: %v", err)
	}
	if _, _, err := repo.Repos().Projects.GetProjectForUser(ctx, projectID, userID, false); !errors.Is(err, apperrors.ErrNotFound) {
		t.Fatalf("get after delete error = %v, want ErrNotFound", err)
	}
}
