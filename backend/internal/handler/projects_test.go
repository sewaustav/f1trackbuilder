package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sort"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sewaustav/f1trackbuilder/backend/internal/store"
)

type fakeSession struct {
	userID    uuid.UUID
	expiresAt time.Time
}

type fakeStore struct {
	mu          sync.Mutex
	users       map[uuid.UUID]store.User
	credentials map[string]store.Credential
	sessions    map[string]fakeSession
	projects    map[uuid.UUID]store.Project
}

func newFakeStore() *fakeStore {
	return &fakeStore{
		users:       make(map[uuid.UUID]store.User),
		credentials: make(map[string]store.Credential),
		sessions:    make(map[string]fakeSession),
		projects:    make(map[uuid.UUID]store.Project),
	}
}

func (f *fakeStore) Ping(context.Context) error { return nil }

func (f *fakeStore) CreateUserWithPassword(
	_ context.Context, email, displayName, secretHash string,
) (store.User, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, exists := f.credentials[email]; exists {
		return store.User{}, store.ErrConflict
	}
	now := time.Now().UTC()
	user := store.User{
		ID:          uuid.New(),
		Email:       email,
		DisplayName: displayName,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	f.users[user.ID] = user
	f.credentials[email] = store.Credential{User: user, SecretHash: secretHash}
	return user, nil
}

func (f *fakeStore) GetPasswordCredential(_ context.Context, email string) (store.Credential, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	credential, ok := f.credentials[email]
	if !ok {
		return store.Credential{}, store.ErrNotFound
	}
	return credential, nil
}

func (f *fakeStore) GetUser(_ context.Context, id uuid.UUID) (store.User, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	user, ok := f.users[id]
	if !ok {
		return store.User{}, store.ErrNotFound
	}
	return user, nil
}

func (f *fakeStore) GetOrCreateOAuthUser(
	_ context.Context, provider, subject, email, displayName string,
) (store.User, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, credential := range f.credentials {
		if credential.User.Email == email {
			return credential.User, nil
		}
	}
	now := time.Now().UTC()
	user := store.User{
		ID:          uuid.New(),
		Email:       email,
		DisplayName: displayName,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	f.users[user.ID] = user
	f.credentials[email] = store.Credential{User: user}
	return user, nil
}

func (f *fakeStore) CreateSession(
	_ context.Context, tokenHash string, userID uuid.UUID, expiresAt time.Time,
) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.sessions[tokenHash] = fakeSession{userID: userID, expiresAt: expiresAt}
	return nil
}

func (f *fakeStore) GetSessionUser(_ context.Context, tokenHash string) (store.User, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	session, ok := f.sessions[tokenHash]
	if !ok || session.expiresAt.Before(time.Now()) {
		return store.User{}, store.ErrNotFound
	}
	user, ok := f.users[session.userID]
	if !ok {
		return store.User{}, store.ErrNotFound
	}
	return user, nil
}

func (f *fakeStore) TouchSession(context.Context, string) error { return nil }

func (f *fakeStore) DeleteSession(_ context.Context, tokenHash string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.sessions, tokenHash)
	return nil
}

func (f *fakeStore) DeleteExpiredSessions(context.Context) error { return nil }

func (f *fakeStore) CreateProject(
	_ context.Context, ownerID, id uuid.UUID, name string,
	data json.RawMessage, schemaVersion int,
) (store.Project, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if id == uuid.Nil {
		id = uuid.New()
	}
	if _, exists := f.projects[id]; exists {
		return store.Project{}, store.ErrConflict
	}
	now := time.Now().UTC()
	owner := ownerID
	project := store.Project{
		ID:            id,
		OwnerID:       &owner,
		Name:          name,
		Data:          append(json.RawMessage(nil), data...),
		Revision:      1,
		SchemaVersion: schemaVersion,
		Visibility:    "private",
		CreatedAt:     now,
		UpdatedAt:     now,
	}
	f.projects[id] = project
	return project, nil
}

func (f *fakeStore) GetProjectForUser(
	_ context.Context, id, userID uuid.UUID,
) (store.Project, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	project, ok := f.projects[id]
	if !ok || project.OwnerID == nil || *project.OwnerID != userID {
		return store.Project{}, store.ErrNotFound
	}
	return project, nil
}

func (f *fakeStore) ListProjectSummaries(
	_ context.Context, userID uuid.UUID, limit, offset int,
) ([]store.ProjectSummary, int, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	all := make([]store.ProjectSummary, 0, len(f.projects))
	for _, project := range f.projects {
		if project.OwnerID == nil || *project.OwnerID != userID {
			continue
		}
		all = append(all, summarize(project))
	}
	sort.Slice(all, func(i, j int) bool {
		return all[i].UpdatedAt.After(all[j].UpdatedAt)
	})

	total := len(all)
	if offset >= total {
		return []store.ProjectSummary{}, total, nil
	}
	all = all[offset:]
	if limit > 0 && limit < len(all) {
		all = all[:limit]
	}
	return all, total, nil
}

func summarize(project store.Project) store.ProjectSummary {
	var parsed struct {
		Points    []json.RawMessage `json:"points"`
		Closed    bool              `json:"closed"`
		SchemaVer int               `json:"schemaVersion"`
	}
	_ = json.Unmarshal(project.Data, &parsed)
	return store.ProjectSummary{
		ID:            project.ID,
		Name:          project.Name,
		Revision:      project.Revision,
		SchemaVersion: project.SchemaVersion,
		Points:        len(parsed.Points),
		Closed:        parsed.Closed,
		Visibility:    project.Visibility,
		CreatedAt:     project.CreatedAt,
		UpdatedAt:     project.UpdatedAt,
	}
}

func (f *fakeStore) UpdateProject(
	_ context.Context, id, actorID uuid.UUID, expectedRevision int,
	name string, data json.RawMessage, schemaVersion int,
) (store.Project, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	project, ok := f.projects[id]
	if !ok || project.OwnerID == nil || *project.OwnerID != actorID {
		return store.Project{}, store.ErrNotFound
	}
	if expectedRevision >= 0 && project.Revision != expectedRevision {
		return store.Project{}, store.ErrConflict
	}
	project.Name = name
	project.Data = append(json.RawMessage(nil), data...)
	project.SchemaVersion = schemaVersion
	project.Revision++
	project.UpdatedAt = time.Now().UTC()
	f.projects[id] = project
	return project, nil
}

func (f *fakeStore) DeleteProject(
	_ context.Context, id, actorID uuid.UUID, expectedRevision int,
) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	project, ok := f.projects[id]
	if !ok || project.OwnerID == nil || *project.OwnerID != actorID {
		return store.ErrNotFound
	}
	if expectedRevision >= 0 && project.Revision != expectedRevision {
		return store.ErrConflict
	}
	delete(f.projects, id)
	return nil
}

func newTestHandler() (*Handler, *fakeStore) {
	fake := newFakeStore()
	return New(fake, nil, Options{
		ElevationMaxBatch: 512,
		SessionTTL:        time.Hour,
		BcryptCost:        4,
		AllowRegistration: true,
	}), fake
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
	Token string     `json:"token"`
	User  store.User `json:"user"`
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
	if payload.Token == "" {
		t.Fatal("register returned empty token")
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

	rec := performRequest(h, http.MethodGet, "/api/v1/auth/me", "", payload.Token)
	if rec.Code != http.StatusOK {
		t.Fatalf("me status = %d: %s", rec.Code, rec.Body.String())
	}

	login := performRequest(h, http.MethodPost, "/api/v1/auth/login",
		`{"email":"DRIVER@example.com","password":"correct-horse"}`, "")
	if login.Code != http.StatusOK {
		t.Fatalf("login status = %d: %s", login.Code, login.Body.String())
	}

	logout := performRequest(h, http.MethodPost, "/api/v1/auth/logout", "", payload.Token)
	if logout.Code != http.StatusNoContent {
		t.Fatalf("logout status = %d", logout.Code)
	}
	if rec := performRequest(h, http.MethodGet, "/api/v1/auth/me", "", payload.Token); rec.Code != http.StatusUnauthorized {
		t.Fatalf("me after logout status = %d, want 401", rec.Code)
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
	fake := newFakeStore()
	h := New(fake, nil, Options{SessionTTL: time.Hour, BcryptCost: 4, AllowRegistration: false})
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
	token := session.Token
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
	var created store.Project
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
			Current store.Project `json:"current"`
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

func TestProjectSchemaVersion(t *testing.T) {
	h, _ := newTestHandler()
	session := registerUser(t, h, "schema@example.com", "correct-horse")

	unsupported := performWithIfMatch(h, http.MethodPut, "/api/v1/projects/"+uuid.NewString(),
		`{"name":"New","data":{"schemaVersion":2,"points":[]}}`, session.Token, `"0"`)
	if unsupported.Code != http.StatusBadRequest {
		t.Fatalf("unsupported schema status = %d, want 400: %s", unsupported.Code, unsupported.Body.String())
	}

	legacy := performWithIfMatch(h, http.MethodPut, "/api/v1/projects/"+uuid.NewString(),
		`{"name":"Legacy","data":{"points":[]}}`, session.Token, `"0"`)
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
		`{"name":"Alice","data":{"schemaVersion":1,"points":[]}}`, alice.Token, `"0"`)
	if create.Code != http.StatusCreated {
		t.Fatalf("create status = %d: %s", create.Code, create.Body.String())
	}

	if rec := performRequest(h, http.MethodGet, "/api/v1/projects/"+id.String(), "", bob.Token); rec.Code != http.StatusNotFound {
		t.Fatalf("bob get status = %d, want 404", rec.Code)
	}
	if rec := performWithIfMatch(h, http.MethodPut, "/api/v1/projects/"+id.String(),
		`{"name":"Hacked","data":{"schemaVersion":1,"points":[]}}`, bob.Token, `"1"`); rec.Code != http.StatusNotFound {
		t.Fatalf("bob update status = %d, want 404", rec.Code)
	}
	if rec := performWithIfMatch(h, http.MethodDelete, "/api/v1/projects/"+id.String(), "", bob.Token, `"1"`); rec.Code != http.StatusNotFound {
		t.Fatalf("bob delete status = %d, want 404", rec.Code)
	}

	list := performRequest(h, http.MethodGet, "/api/v1/projects", "", bob.Token)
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

var (
	_ Store = (*fakeStore)(nil)
)
