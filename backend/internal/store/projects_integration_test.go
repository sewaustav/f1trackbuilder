package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"reflect"
	"testing"
	"time"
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

// TestProjectCRUDIntegration runs only when TEST_DATABASE_URL is provided.
// CI starts PostgreSQL and points this variable at it; local `go test ./...`
// remains fast and does not require a database.
func TestProjectCRUDIntegration(t *testing.T) {
	databaseURL := os.Getenv("TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("TEST_DATABASE_URL is not set")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	st, err := New(ctx, databaseURL)
	if err != nil {
		t.Fatalf("connect database: %v", err)
	}
	defer st.Close()

	if err := st.Migrate(ctx); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	name := fmt.Sprintf("integration-%d", time.Now().UnixNano())
	created, err := st.CreateProject(ctx, name, json.RawMessage(`{"closed":true}`))
	if err != nil {
		t.Fatalf("create project: %v", err)
	}
	if created.Name != name {
		t.Fatalf("name = %q, want %q", created.Name, name)
	}

	loaded, err := st.GetProject(ctx, created.ID)
	if err != nil {
		t.Fatalf("get project: %v", err)
	}
	assertJSONEqual(t, loaded.Data, `{"closed":true}`)

	projects, err := st.ListProjects(ctx, 200, 0)
	if err != nil {
		t.Fatalf("list projects: %v", err)
	}
	found := false
	for _, project := range projects {
		if project.ID == created.ID {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("created project %s not found in list", created.ID)
	}

	updated, err := st.UpdateProject(ctx, created.ID, name+" updated", json.RawMessage(`{"closed":false}`))
	if err != nil {
		t.Fatalf("update project: %v", err)
	}
	if updated.Name != name+" updated" {
		t.Fatalf("unexpected update name: %+v", updated)
	}
	assertJSONEqual(t, updated.Data, `{"closed":false}`)

	if err := st.DeleteProject(ctx, created.ID); err != nil {
		t.Fatalf("delete project: %v", err)
	}
	if _, err := st.GetProject(ctx, created.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get after delete error = %v, want ErrNotFound", err)
	}
	if err := st.DeleteProject(ctx, created.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("second delete error = %v, want ErrNotFound", err)
	}
}
