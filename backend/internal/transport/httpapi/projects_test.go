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
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sewaustav/f1trackbuilder/backend/internal/auth"
	elevprovider "github.com/sewaustav/f1trackbuilder/backend/internal/elevation"
	"github.com/sewaustav/f1trackbuilder/backend/internal/model"
	"github.com/sewaustav/f1trackbuilder/backend/internal/repository/memory"
	authsvc "github.com/sewaustav/f1trackbuilder/backend/internal/service/auth"
	elevsvc "github.com/sewaustav/f1trackbuilder/backend/internal/service/elevation"
	projectsvc "github.com/sewaustav/f1trackbuilder/backend/internal/service/project"
)

type testElevation struct {
	batch func(context.Context, []elevprovider.Point) (elevsvc.Result, error)
}

func (t testElevation) Batch(
	ctx context.Context,
	points []elevprovider.Point,
) (elevsvc.Result, error) {
	if t.batch != nil {
		return t.batch(ctx, points)
	}
	return elevsvc.Result{}, nil
}

func newTestHandler() (*Handler, *memory.Store) {
	return newTestHandlerWithElevation(testElevation{})
}

func newTestHandlerWithElevation(elevation ElevationService) (*Handler, *memory.Store) {
	return newTestHandlerWithOptions(elevation, Options{})
}

func newTestHandlerWithOptions(
	elevation ElevationService,
	opts Options,
) (*Handler, *memory.Store) {
	store := memory.New()
	authService := authsvc.New(store, authsvc.Config{
		AccessTTL:         time.Hour,
		RefreshTTL:        time.Hour,
		BcryptCost:        4,
		AllowRegistration: true,
		OAuth:             auth.NewOAuthRegistry(nil),
	})
	opts.HealthCheck = store.Ping
	h := New(authService, projectsvc.New(store), elevation, opts)
	return h, store
}

func performRequest(h *Handler, method, path, body, token string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	h.Router([]string{"http://localhost:5173"}).ServeHTTP(rec, req)
	return rec
}

func performWithIfMatch(h *Handler, method, path, body, token, ifMatch string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if ifMatch != "" {
		req.Header.Set("If-Match", ifMatch)
	}
	rec := httptest.NewRecorder()
	h.Router([]string{"http://localhost:5173"}).ServeHTTP(rec, req)
	return rec
}

type sessionPayload struct {
	AccessToken  string     `json:"accessToken"`
	RefreshToken string     `json:"refreshToken"`
	User         model.User `json:"user"`
}

func registerUser(t *testing.T, h *Handler, email, password string) sessionPayload {
	t.Helper()
	rec := performRequest(h, http.MethodPost, "/api/v1/auth/register",
		`{"email":"`+email+`","password":"`+password+`"}`, "")
	if rec.Code != http.StatusCreated {
		t.Fatalf("register status = %d: %s", rec.Code, rec.Body.String())
	}
	var payload sessionPayload
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode register: %v", err)
	}
	if payload.AccessToken == "" || payload.RefreshToken == "" {
		t.Fatal("register returned an incomplete token pair")
	}
	return payload
}

func TestAuthLifecycle(t *testing.T) {
	h, _ := newTestHandler()
	payload := registerUser(t, h, "driver@example.com", "correct-horse")

	if payload.User.Email != "driver@example.com" {
		t.Fatalf("email = %q", payload.User.Email)
	}
	if payload.User.DisplayName != "driver" {
		t.Fatalf("display name = %q, want driver", payload.User.DisplayName)
	}

	rec := performRequest(h, http.MethodGet, "/api/v1/auth/me", "", payload.AccessToken)
	if rec.Code != http.StatusOK {
		t.Fatalf("me status = %d: %s", rec.Code, rec.Body.String())
	}

	login := performRequest(h, http.MethodPost, "/api/v1/auth/login",
		`{"email":"DRIVER@example.com","password":"correct-horse"}`, "")
	if login.Code != http.StatusOK {
		t.Fatalf("login status = %d: %s", login.Code, login.Body.String())
	}

	refresh := performRequest(h, http.MethodPost, "/api/v1/auth/refresh",
		`{"refreshToken":"`+payload.RefreshToken+`"}`, "")
	if refresh.Code != http.StatusOK {
		t.Fatalf("refresh status = %d: %s", refresh.Code, refresh.Body.String())
	}
	var refreshed sessionPayload
	if err := json.Unmarshal(refresh.Body.Bytes(), &refreshed); err != nil {
		t.Fatalf("decode refresh: %v", err)
	}
	if refreshed.AccessToken == "" || refreshed.AccessToken == payload.AccessToken {
		t.Fatalf("refresh did not rotate access token: %+v", refreshed)
	}
	if refreshed.RefreshToken != payload.RefreshToken {
		t.Fatal("refresh token should stay stable")
	}
	if rec := performRequest(h, http.MethodGet, "/api/v1/auth/me", "", payload.AccessToken); rec.Code != http.StatusUnauthorized {
		t.Fatalf("old access token status = %d, want 401", rec.Code)
	}
	if rec := performRequest(h, http.MethodGet, "/api/v1/auth/me", "", refreshed.AccessToken); rec.Code != http.StatusOK {
		t.Fatalf("refreshed access token status = %d: %s", rec.Code, rec.Body.String())
	}

	logout := performRequest(h, http.MethodPost, "/api/v1/auth/logout",
		`{"refreshToken":"`+refreshed.RefreshToken+`"}`, "")
	if logout.Code != http.StatusNoContent {
		t.Fatalf("logout status = %d", logout.Code)
	}
	if rec := performRequest(h, http.MethodGet, "/api/v1/auth/me", "", refreshed.AccessToken); rec.Code != http.StatusUnauthorized {
		t.Fatalf("me after logout status = %d, want 401", rec.Code)
	}
	if rec := performRequest(h, http.MethodPost, "/api/v1/auth/refresh",
		`{"refreshToken":"`+refreshed.RefreshToken+`"}`, ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("refresh after logout status = %d, want 401", rec.Code)
	}

	// Older clients still sign out with a bearer access token.
	var loginSession sessionPayload
	if err := json.Unmarshal(login.Body.Bytes(), &loginSession); err != nil {
		t.Fatalf("decode login: %v", err)
	}
	if rec := performRequest(h, http.MethodPost, "/api/v1/auth/logout", "", loginSession.AccessToken); rec.Code != http.StatusNoContent {
		t.Fatalf("bearer logout status = %d", rec.Code)
	}
}

func TestAuthErrors(t *testing.T) {
	h, _ := newTestHandler()

	tests := []struct {
		name   string
		body   string
		status int
	}{
		{"invalid email", `{"email":"nope","password":"correct-horse"}`, http.StatusBadRequest},
		{"short password", `{"email":"a@b.com","password":"short"}`, http.StatusBadRequest},
		{"invalid json", `{`, http.StatusBadRequest},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := performRequest(h, http.MethodPost, "/api/v1/auth/register", tt.body, "")
			if rec.Code != tt.status {
				t.Fatalf("status = %d, want %d: %s", rec.Code, tt.status, rec.Body.String())
			}
		})
	}

	registerUser(t, h, "taken@example.com", "correct-horse")
	duplicate := performRequest(h, http.MethodPost, "/api/v1/auth/register",
		`{"email":"TAKEN@example.com","password":"correct-horse"}`, "")
	if duplicate.Code != http.StatusConflict {
		t.Fatalf("duplicate status = %d, want 409", duplicate.Code)
	}

	wrong := performRequest(h, http.MethodPost, "/api/v1/auth/login",
		`{"email":"taken@example.com","password":"wrong-password"}`, "")
	if wrong.Code != http.StatusUnauthorized {
		t.Fatalf("wrong password status = %d, want 401", wrong.Code)
	}
	unknown := performRequest(h, http.MethodPost, "/api/v1/auth/login",
		`{"email":"ghost@example.com","password":"correct-horse"}`, "")
	if unknown.Code != http.StatusUnauthorized {
		t.Fatalf("unknown user status = %d, want 401", unknown.Code)
	}
}

func TestRegistrationCanBeDisabled(t *testing.T) {
	store := memory.New()
	authService := authsvc.New(store, authsvc.Config{
		AccessTTL:         time.Hour,
		RefreshTTL:        time.Hour,
		BcryptCost:        4,
		AllowRegistration: false,
	})
	h := New(authService, projectsvc.New(store), testElevation{}, Options{
		HealthCheck: store.Ping,
	})
	rec := performRequest(h, http.MethodPost, "/api/v1/auth/register",
		`{"email":"a@b.com","password":"correct-horse"}`, "")
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
}

func TestProjectsRequireAuth(t *testing.T) {
	h, _ := newTestHandler()
	rec := performRequest(h, http.MethodGet, "/api/v1/projects", "", "")
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", rec.Code)
	}
}

func TestProjectCRUD(t *testing.T) {
	h, _ := newTestHandler()
	session := registerUser(t, h, "owner@example.com", "correct-horse")
	token := session.AccessToken
	id := uuid.New()

	create := performWithIfMatch(h, http.MethodPut, "/api/v1/projects/"+id.String(),
		`{"name":"Test circuit","data":{"schemaVersion":1,"closed":true,"points":[{"id":"p1"},{"id":"p2"}]}}`,
		token, `"0"`)
	if create.Code != http.StatusCreated {
		t.Fatalf("create status = %d: %s", create.Code, create.Body.String())
	}
	if got := create.Header().Get("ETag"); got != `"1"` {
		t.Fatalf("create ETag = %q, want \"1\"", got)
	}
	var created model.Project
	if err := json.Unmarshal(create.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode create: %v", err)
	}
	if created.Revision != 1 || created.Name != "Test circuit" {
		t.Fatalf("unexpected project: %+v", created)
	}

	t.Run("list is summary only", func(t *testing.T) {
		rec := performRequest(h, http.MethodGet, "/api/v1/projects", "", token)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
		}
		var payload struct {
			Projects []map[string]any `json:"projects"`
			Total    int              `json:"total"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
			t.Fatalf("decode list: %v", err)
		}
		if payload.Total != 1 || len(payload.Projects) != 1 {
			t.Fatalf("unexpected list payload: %+v", payload)
		}
		if _, hasData := payload.Projects[0]["data"]; hasData {
			t.Fatal("summary must not include data")
		}
		if payload.Projects[0]["points"].(float64) != 2 {
			t.Fatalf("points = %v, want 2", payload.Projects[0]["points"])
		}
	})

	t.Run("get sets etag", func(t *testing.T) {
		rec := performRequest(h, http.MethodGet, "/api/v1/projects/"+id.String(), "", token)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
		}
		if got := rec.Header().Get("ETag"); got != `"1"` {
			t.Fatalf("ETag = %q, want \"1\"", got)
		}
	})

	t.Run("update requires if-match", func(t *testing.T) {
		rec := performRequest(h, http.MethodPut, "/api/v1/projects/"+id.String(),
			`{"name":"Updated","data":{"schemaVersion":1,"points":[]}}`, token)
		if rec.Code != http.StatusPreconditionRequired {
			t.Fatalf("status = %d, want 428: %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("update with revision", func(t *testing.T) {
		rec := performWithIfMatch(h, http.MethodPut, "/api/v1/projects/"+id.String(),
			`{"name":"Updated","data":{"schemaVersion":1,"points":[]}}`, token, `"1"`)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
		}
		if got := rec.Header().Get("ETag"); got != `"2"` {
			t.Fatalf("ETag = %q, want \"2\"", got)
		}
	})

	t.Run("stale revision conflicts", func(t *testing.T) {
		rec := performWithIfMatch(h, http.MethodPut, "/api/v1/projects/"+id.String(),
			`{"name":"Stale","data":{"schemaVersion":1,"points":[]}}`, token, `"1"`)
		if rec.Code != http.StatusConflict {
			t.Fatalf("status = %d, want 409: %s", rec.Code, rec.Body.String())
		}
		var payload struct {
			Current model.Project `json:"current"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
			t.Fatalf("decode conflict: %v", err)
		}
		if payload.Current.Revision != 2 {
			t.Fatalf("current revision = %d, want 2", payload.Current.Revision)
		}
	})

	t.Run("create-only conflict", func(t *testing.T) {
		rec := performWithIfMatch(h, http.MethodPut, "/api/v1/projects/"+id.String(),
			`{"name":"Dup","data":{"schemaVersion":1,"points":[]}}`, token, `"0"`)
		if rec.Code != http.StatusConflict {
			t.Fatalf("status = %d, want 409", rec.Code)
		}
	})

	t.Run("delete requires if-match", func(t *testing.T) {
		rec := performRequest(h, http.MethodDelete, "/api/v1/projects/"+id.String(), "", token)
		if rec.Code != http.StatusPreconditionRequired {
			t.Fatalf("status = %d, want 428", rec.Code)
		}
	})

	t.Run("delete with stale revision", func(t *testing.T) {
		rec := performWithIfMatch(h, http.MethodDelete, "/api/v1/projects/"+id.String(), "", token, `"1"`)
		if rec.Code != http.StatusConflict {
			t.Fatalf("status = %d, want 409", rec.Code)
		}
	})

	t.Run("delete", func(t *testing.T) {
		rec := performWithIfMatch(h, http.MethodDelete, "/api/v1/projects/"+id.String(), "", token, `"2"`)
		if rec.Code != http.StatusNoContent {
			t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
		}
		if rec := performRequest(h, http.MethodGet, "/api/v1/projects/"+id.String(), "", token); rec.Code != http.StatusNotFound {
			t.Fatalf("get after delete status = %d, want 404", rec.Code)
		}
	})
}

func TestCreateProjectConflictKeepsLegacyPayload(t *testing.T) {
	h, _ := newTestHandler()
	session := registerUser(t, h, "duplicate@example.com", "correct-horse")
	id := uuid.New()
	body := `{"id":"` + id.String() + `","name":"First","data":{"schemaVersion":1,"points":[]}}`

	create := performRequest(h, http.MethodPost, "/api/v1/projects", body, session.AccessToken)
	if create.Code != http.StatusCreated {
		t.Fatalf("create status = %d: %s", create.Code, create.Body.String())
	}

	duplicate := performRequest(h, http.MethodPost, "/api/v1/projects", body, session.AccessToken)
	if duplicate.Code != http.StatusConflict {
		t.Fatalf("duplicate status = %d, want 409: %s", duplicate.Code, duplicate.Body.String())
	}
	var payload struct {
		Error   string          `json:"error"`
		Message string          `json:"message"`
		Current json.RawMessage `json:"current"`
	}
	if err := json.Unmarshal(duplicate.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode duplicate: %v", err)
	}
	if payload.Error != "conflict" || payload.Message != "project with this id already exists" {
		t.Fatalf("unexpected duplicate payload: %+v", payload)
	}
	if len(payload.Current) != 0 {
		t.Fatalf("duplicate response must not include current: %s", payload.Current)
	}
}

func TestProjectSchemaVersion(t *testing.T) {
	h, _ := newTestHandler()
	session := registerUser(t, h, "schema@example.com", "correct-horse")

	unsupported := performWithIfMatch(h, http.MethodPut, "/api/v1/projects/"+uuid.NewString(),
		`{"name":"New","data":{"schemaVersion":2,"points":[]}}`, session.AccessToken, `"0"`)
	if unsupported.Code != http.StatusBadRequest {
		t.Fatalf("unsupported schema status = %d, want 400: %s", unsupported.Code, unsupported.Body.String())
	}

	legacy := performWithIfMatch(h, http.MethodPut, "/api/v1/projects/"+uuid.NewString(),
		`{"name":"Legacy","data":{"points":[]}}`, session.AccessToken, `"0"`)
	if legacy.Code != http.StatusCreated {
		t.Fatalf("legacy schema status = %d, want 201: %s", legacy.Code, legacy.Body.String())
	}
}

func TestProjectOwnership(t *testing.T) {
	h, _ := newTestHandler()
	alice := registerUser(t, h, "alice@example.com", "correct-horse")
	bob := registerUser(t, h, "bob@example.com", "correct-horse")
	id := uuid.New()

	create := performWithIfMatch(h, http.MethodPut, "/api/v1/projects/"+id.String(),
		`{"name":"Alice","data":{"schemaVersion":1,"points":[]}}`, alice.AccessToken, `"0"`)
	if create.Code != http.StatusCreated {
		t.Fatalf("create status = %d: %s", create.Code, create.Body.String())
	}

	if rec := performRequest(h, http.MethodGet, "/api/v1/projects/"+id.String(), "", bob.AccessToken); rec.Code != http.StatusNotFound {
		t.Fatalf("bob get status = %d, want 404", rec.Code)
	}
	if rec := performWithIfMatch(h, http.MethodPut, "/api/v1/projects/"+id.String(),
		`{"name":"Hacked","data":{"schemaVersion":1,"points":[]}}`, bob.AccessToken, `"1"`); rec.Code != http.StatusNotFound {
		t.Fatalf("bob update status = %d, want 404", rec.Code)
	}
	if rec := performWithIfMatch(h, http.MethodDelete, "/api/v1/projects/"+id.String(), "", bob.AccessToken, `"1"`); rec.Code != http.StatusNotFound {
		t.Fatalf("bob delete status = %d, want 404", rec.Code)
	}

	list := performRequest(h, http.MethodGet, "/api/v1/projects", "", bob.AccessToken)
	var payload struct {
		Total int `json:"total"`
	}
	if err := json.Unmarshal(list.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode bob list: %v", err)
	}
	if payload.Total != 0 {
		t.Fatalf("bob total = %d, want 0", payload.Total)
	}
}
