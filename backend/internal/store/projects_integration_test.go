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

	"github.com/google/uuid"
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
// CI starts PostgreSQL and points this variable at it; local `go test ./...`
// remains fast and does not require a database.
func TestAuthAndProjectsIntegration(t *testing.T) {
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

	suffix := time.Now().UnixNano()
	email := fmt.Sprintf("integration-%d@example.com", suffix)
	user, err := st.CreateUserWithPassword(ctx, email, "Integration", "hash")
	if err != nil {
		t.Fatalf("create user: %v", err)
	}
	defer func() { _, _ = st.Pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, user.ID) }()

	if _, err := st.CreateUserWithPassword(ctx, email, "Duplicate", "hash"); !errors.Is(err, ErrConflict) {
		t.Fatalf("duplicate user error = %v, want ErrConflict", err)
	}

	credential, err := st.GetPasswordCredential(ctx, email)
	if err != nil {
		t.Fatalf("get credential: %v", err)
	}
	if credential.User.ID != user.ID || credential.SecretHash != "hash" {
		t.Fatalf("unexpected credential: %+v", credential)
	}

	tokenHash := fmt.Sprintf("session-%d", suffix)
	if err := st.CreateSession(ctx, tokenHash, user.ID, time.Now().Add(time.Hour)); err != nil {
		t.Fatalf("create session: %v", err)
	}
	sessionUser, err := st.GetSessionUser(ctx, tokenHash)
	if err != nil {
		t.Fatalf("get session user: %v", err)
	}
	if sessionUser.ID != user.ID {
		t.Fatalf("session user = %s, want %s", sessionUser.ID, user.ID)
	}
	if err := st.DeleteSession(ctx, tokenHash); err != nil {
		t.Fatalf("delete session: %v", err)
	}
	if _, err := st.GetSessionUser(ctx, tokenHash); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get deleted session error = %v, want ErrNotFound", err)
	}

	otherEmail := fmt.Sprintf("other-%d@example.com", suffix)
	other, err := st.CreateUserWithPassword(ctx, otherEmail, "Other", "hash")
	if err != nil {
		t.Fatalf("create other user: %v", err)
	}
	defer func() { _, _ = st.Pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, other.ID) }()

	projectID := uuid.New()
	created, err := st.CreateProject(
		ctx, user.ID, projectID, "Integration",
		json.RawMessage(`{"schemaVersion":1,"closed":true,"points":[{},{}]}`), 1,
	)
	if err != nil {
		t.Fatalf("create project: %v", err)
	}
	if created.ID != projectID || created.Revision != 1 || created.SchemaVersion != 1 {
		t.Fatalf("unexpected created project: %+v", created)
	}
	if created.OwnerID == nil || *created.OwnerID != user.ID {
		t.Fatalf("owner = %v, want %s", created.OwnerID, user.ID)
	}

	// OAuth identities link to the same user when the verified email matches.
	linked, err := st.GetOrCreateOAuthUser(ctx, "google", "google-subject", email, "Integration")
	if err != nil {
		t.Fatalf("link oauth identity: %v", err)
	}
	if linked.ID != user.ID {
		t.Fatalf("linked user = %s, want %s", linked.ID, user.ID)
	}
	again, err := st.GetOrCreateOAuthUser(ctx, "google", "google-subject", "other@example.com", "Ignored")
	if err != nil {
		t.Fatalf("resolve oauth identity: %v", err)
	}
	if again.ID != user.ID {
		t.Fatalf("resolved user = %s, want %s", again.ID, user.ID)
	}
	githubUser, err := st.GetOrCreateOAuthUser(ctx, "github", "github-subject", otherEmail, "Other")
	if err != nil {
		t.Fatalf("create github identity: %v", err)
	}
	if githubUser.ID != other.ID {
		t.Fatalf("github user = %s, want %s", githubUser.ID, other.ID)
	}

	if _, err := st.CreateProject(ctx, user.ID, projectID, "Duplicate", json.RawMessage(`{}`), 1); !errors.Is(err, ErrConflict) {
		t.Fatalf("duplicate project error = %v, want ErrConflict", err)
	}

	loaded, err := st.GetProjectForUser(ctx, projectID, user.ID)
	if err != nil {
		t.Fatalf("get project: %v", err)
	}
	assertJSONEqual(t, loaded.Data, `{"schemaVersion":1,"closed":true,"points":[{},{}]}`)
	if _, err := st.GetProjectForUser(ctx, projectID, other.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other user get error = %v, want ErrNotFound", err)
	}

	// Membership is the foundation for shared editing. An editor can update
	// but cannot delete; ownership is reserved for the owner.
	if _, err := st.Pool.Exec(ctx, `
		INSERT INTO project_members (project_id, user_id, role)
		VALUES ($1, $2, 'editor')
	`, projectID, other.ID); err != nil {
		t.Fatalf("add member: %v", err)
	}
	if _, err := st.GetProjectForUser(ctx, projectID, other.ID); err != nil {
		t.Fatalf("member get project: %v", err)
	}
	if err := st.DeleteProject(ctx, projectID, other.ID, -1); !errors.Is(err, ErrNotFound) {
		t.Fatalf("editor delete error = %v, want ErrNotFound", err)
	}

	summaries, total, err := st.ListProjectSummaries(ctx, user.ID, 50, 0)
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

	updated, err := st.UpdateProject(
		ctx, projectID, user.ID, 1, "Updated",
		json.RawMessage(`{"schemaVersion":1,"closed":false,"points":[]}`), 1,
	)
	if err != nil {
		t.Fatalf("update project: %v", err)
	}
	if updated.Revision != 2 || updated.Name != "Updated" {
		t.Fatalf("unexpected update: %+v", updated)
	}

	if _, err := st.UpdateProject(ctx, projectID, user.ID, 1, "Stale", json.RawMessage(`{}`), 1); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale update error = %v, want ErrConflict", err)
	}
	if err := st.DeleteProject(ctx, projectID, user.ID, 1); !errors.Is(err, ErrConflict) {
		t.Fatalf("stale delete error = %v, want ErrConflict", err)
	}
	if err := st.DeleteProject(ctx, projectID, user.ID, 2); err != nil {
		t.Fatalf("delete project: %v", err)
	}
	if _, err := st.GetProjectForUser(ctx, projectID, user.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("get after delete error = %v, want ErrNotFound", err)
	}
}
