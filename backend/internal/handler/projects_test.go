package handler

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sewaustav/f1trackbuilder/backend/internal/store"
)

type fakeProjectStore struct {
	mu       sync.Mutex
	projects map[uuid.UUID]store.Project
}

func newFakeProjectStore() *fakeProjectStore {
	return &fakeProjectStore{projects: make(map[uuid.UUID]store.Project)}
}

func (f *fakeProjectStore) Ping(context.Context) error { return nil }

func (f *fakeProjectStore) CreateProject(_ context.Context, name string, data json.RawMessage) (store.Project, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	now := time.Now().UTC()
	p := store.Project{
		ID:        uuid.New(),
		Name:      name,
		Data:      append(json.RawMessage(nil), data...),
		CreatedAt: now,
		UpdatedAt: now,
	}
	f.projects[p.ID] = p
	return p, nil
}

func (f *fakeProjectStore) ListProjects(_ context.Context, limit, offset int) ([]store.Project, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]store.Project, 0, len(f.projects))
	for _, p := range f.projects {
		out = append(out, p)
	}
	if offset >= len(out) {
		return []store.Project{}, nil
	}
	out = out[offset:]
	if limit > 0 && limit < len(out) {
		out = out[:limit]
	}
	return out, nil
}

func (f *fakeProjectStore) GetProject(_ context.Context, id uuid.UUID) (store.Project, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	p, ok := f.projects[id]
	if !ok {
		return store.Project{}, store.ErrNotFound
	}
	return p, nil
}

func (f *fakeProjectStore) UpdateProject(_ context.Context, id uuid.UUID, name string, data json.RawMessage) (store.Project, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	p, ok := f.projects[id]
	if !ok {
		return store.Project{}, store.ErrNotFound
	}
	p.Name = name
	p.Data = append(json.RawMessage(nil), data...)
	p.UpdatedAt = time.Now().UTC()
	f.projects[id] = p
	return p, nil
}

func (f *fakeProjectStore) DeleteProject(_ context.Context, id uuid.UUID) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if _, ok := f.projects[id]; !ok {
		return store.ErrNotFound
	}
	delete(f.projects, id)
	return nil
}

func newTestHandler() (*Handler, *fakeProjectStore) {
	fake := newFakeProjectStore()
	return New(fake, nil, 512), fake
}

func performRequest(h *Handler, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	h.Router([]string{"http://localhost:5173"}).ServeHTTP(rec, req)
	return rec
}

func TestCreateProject(t *testing.T) {
	h, _ := newTestHandler()
	rec := performRequest(h, http.MethodPost, "/api/v1/projects", `{"name":"  Test track  ","data":{"closed":true}}`)

	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusCreated, rec.Body.String())
	}
	var created store.Project
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if created.Name != "Test track" {
		t.Fatalf("name = %q, want %q", created.Name, "Test track")
	}
	if created.ID == uuid.Nil {
		t.Fatal("created project has nil id")
	}
	if string(created.Data) != `{"closed":true}` {
		t.Fatalf("data = %s", created.Data)
	}
}

func TestCreateProjectDefaultsName(t *testing.T) {
	h, _ := newTestHandler()
	rec := performRequest(h, http.MethodPost, "/api/v1/projects", `{"data":{"points":[]}}`)
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	var created store.Project
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if created.Name != "Untitled" {
		t.Fatalf("name = %q, want Untitled", created.Name)
	}
}

func TestCreateProjectValidation(t *testing.T) {
	tests := []struct {
		name string
		body string
	}{
		{name: "invalid JSON", body: `{`},
		{name: "missing data", body: `{"name":"x"}`},
		{name: "array data", body: `{"name":"x","data":[]}`},
		{name: "string data", body: `{"name":"x","data":"oops"}`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			h, _ := newTestHandler()
			rec := performRequest(h, http.MethodPost, "/api/v1/projects", tt.body)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusBadRequest, rec.Body.String())
			}
		})
	}
}

func TestProjectCRUD(t *testing.T) {
	h, _ := newTestHandler()
	create := performRequest(h, http.MethodPost, "/api/v1/projects", `{"name":"Original","data":{"closed":false}}`)
	var project store.Project
	if err := json.Unmarshal(create.Body.Bytes(), &project); err != nil {
		t.Fatalf("decode create: %v", err)
	}

	t.Run("list", func(t *testing.T) {
		rec := performRequest(h, http.MethodGet, "/api/v1/projects", "")
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d", rec.Code)
		}
		var payload struct {
			Projects []store.Project `json:"projects"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
			t.Fatalf("decode list: %v", err)
		}
		if len(payload.Projects) != 1 || payload.Projects[0].ID != project.ID {
			t.Fatalf("unexpected projects: %+v", payload.Projects)
		}
	})

	t.Run("get", func(t *testing.T) {
		rec := performRequest(h, http.MethodGet, "/api/v1/projects/"+project.ID.String(), "")
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
		}
	})

	t.Run("get errors", func(t *testing.T) {
		if rec := performRequest(h, http.MethodGet, "/api/v1/projects/not-a-uuid", ""); rec.Code != http.StatusBadRequest {
			t.Fatalf("invalid id status = %d, want %d", rec.Code, http.StatusBadRequest)
		}
		if rec := performRequest(h, http.MethodGet, "/api/v1/projects/"+uuid.NewString(), ""); rec.Code != http.StatusNotFound {
			t.Fatalf("missing id status = %d, want %d", rec.Code, http.StatusNotFound)
		}
	})

	t.Run("update", func(t *testing.T) {
		rec := performRequest(h, http.MethodPut, "/api/v1/projects/"+project.ID.String(), `{"name":"Updated","data":{"closed":true}}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
		}
		var updated store.Project
		if err := json.Unmarshal(rec.Body.Bytes(), &updated); err != nil {
			t.Fatalf("decode update: %v", err)
		}
		if updated.Name != "Updated" || string(updated.Data) != `{"closed":true}` {
			t.Fatalf("unexpected update: %+v", updated)
		}
	})

	t.Run("delete", func(t *testing.T) {
		rec := performRequest(h, http.MethodDelete, "/api/v1/projects/"+project.ID.String(), "")
		if rec.Code != http.StatusNoContent {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusNoContent)
		}
		if rec := performRequest(h, http.MethodGet, "/api/v1/projects/"+project.ID.String(), ""); rec.Code != http.StatusNotFound {
			t.Fatalf("get after delete status = %d, want %d", rec.Code, http.StatusNotFound)
		}
	})
}

func TestDeleteProjectNotFound(t *testing.T) {
	h, _ := newTestHandler()
	rec := performRequest(h, http.MethodDelete, "/api/v1/projects/"+uuid.NewString(), "")
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusNotFound)
	}
}

var _ ProjectStore = (*fakeProjectStore)(nil)
