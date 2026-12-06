package store

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type Project struct {
	ID            uuid.UUID       `json:"id"`
	OwnerID       *uuid.UUID      `json:"ownerId,omitempty"`
	Name          string          `json:"name"`
	Data          json.RawMessage `json:"data"`
	Revision      int             `json:"revision"`
	SchemaVersion int             `json:"schemaVersion"`
	Visibility    string          `json:"visibility"`
	Slug          *string         `json:"slug,omitempty"`
	PublishedAt   *time.Time      `json:"publishedAt,omitempty"`
	CreatedAt     time.Time       `json:"createdAt"`
	UpdatedAt     time.Time       `json:"updatedAt"`
}

// ProjectSummary is the list DTO. It intentionally excludes `data` so listing
// projects stays cheap even when tracks contain tens of thousands of points.
type ProjectSummary struct {
	ID            uuid.UUID `json:"id"`
	Name          string    `json:"name"`
	Revision      int       `json:"revision"`
	SchemaVersion int       `json:"schemaVersion"`
	Points        int       `json:"points"`
	Closed        bool      `json:"closed"`
	Visibility    string    `json:"visibility"`
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

const (
	RoleOwner  = "owner"
	RoleEditor = "editor"
	RoleViewer = "viewer"
)

type rowQuerier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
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

// projectRole resolves the caller's role. Rows the user cannot access are
// reported as ErrNotFound so the API does not leak project existence.
func projectRole(ctx context.Context, q rowQuerier, projectID, userID uuid.UUID, allowed ...string) (string, error) {
	var role string
	err := q.QueryRow(ctx, `
		SELECT CASE
			WHEN p.owner_id = $2 THEN 'owner'
			ELSE COALESCE((
				SELECT m.role FROM project_members m
				WHERE m.project_id = p.id AND m.user_id = $2
			), '')
		END
		FROM projects p
		WHERE p.id = $1
	`, projectID, userID).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	if role == "" {
		return "", ErrNotFound
	}
	if len(allowed) > 0 {
		for _, candidate := range allowed {
			if role == candidate {
				return role, nil
			}
		}
		return "", ErrNotFound
	}
	return role, nil
}

// CreateProject stores a project owned by ownerID. A nil id lets the server
// generate one; clients normally provide their own UUID for offline-first
// idempotency.
func (s *Store) CreateProject(
	ctx context.Context,
	ownerID uuid.UUID,
	id uuid.UUID,
	name string,
	data json.RawMessage,
	schemaVersion int,
) (Project, error) {
	if id == uuid.Nil {
		id = uuid.New()
	}
	project := Project{
		ID:            id,
		OwnerID:       &ownerID,
		Name:          name,
		Data:          data,
		Revision:      1,
		SchemaVersion: schemaVersion,
		Visibility:    "private",
	}

	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return Project{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	err = tx.QueryRow(ctx, `
		INSERT INTO projects (id, owner_id, name, data, schema_version)
		VALUES ($1, $2, $3, $4, $5)
		RETURNING revision, visibility, created_at, updated_at
	`, project.ID, ownerID, project.Name, project.Data, project.SchemaVersion).Scan(
		&project.Revision,
		&project.Visibility,
		&project.CreatedAt,
		&project.UpdatedAt,
	)
	if err != nil {
		if isUniqueViolation(err) {
			return Project{}, ErrConflict
		}
		return Project{}, err
	}

	if err := insertProjectEvent(ctx, tx, project.ID, ownerID, project.Revision, "create"); err != nil {
		return Project{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Project{}, err
	}
	return project, nil
}

func (s *Store) GetProject(ctx context.Context, id uuid.UUID) (Project, error) {
	var p Project
	err := s.Pool.QueryRow(ctx, `
		SELECT id, owner_id, name, data, revision, schema_version,
		       visibility, slug, published_at, created_at, updated_at
		FROM projects WHERE id = $1
	`, id).Scan(
		&p.ID, &p.OwnerID, &p.Name, &p.Data, &p.Revision, &p.SchemaVersion,
		&p.Visibility, &p.Slug, &p.PublishedAt, &p.CreatedAt, &p.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return Project{}, ErrNotFound
	}
	return p, err
}

// GetProjectForUser returns a project only when the user owns it or is a
// member. This is the read path used by the HTTP layer.
func (s *Store) GetProjectForUser(ctx context.Context, id, userID uuid.UUID) (Project, error) {
	var p Project
	err := s.Pool.QueryRow(ctx, `
		SELECT p.id, p.owner_id, p.name, p.data, p.revision, p.schema_version,
		       p.visibility, p.slug, p.published_at, p.created_at, p.updated_at
		FROM projects p
		WHERE p.id = $1 AND (
			p.owner_id = $2 OR EXISTS (
				SELECT 1 FROM project_members m
				WHERE m.project_id = p.id AND m.user_id = $2
			)
		)
	`, id, userID).Scan(
		&p.ID, &p.OwnerID, &p.Name, &p.Data, &p.Revision, &p.SchemaVersion,
		&p.Visibility, &p.Slug, &p.PublishedAt, &p.CreatedAt, &p.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return Project{}, ErrNotFound
	}
	return p, err
}

// ListProjectSummaries returns projects visible to the user plus the total
// count for pagination.
func (s *Store) ListProjectSummaries(
	ctx context.Context,
	userID uuid.UUID,
	limit, offset int,
) ([]ProjectSummary, int, error) {
	limit, offset = normalizeLimitOffset(limit, offset)

	var total int
	if err := s.Pool.QueryRow(ctx, `
		SELECT count(*)
		FROM projects p
		WHERE p.owner_id = $1 OR EXISTS (
			SELECT 1 FROM project_members m
			WHERE m.project_id = p.id AND m.user_id = $1
		)
	`, userID).Scan(&total); err != nil {
		return nil, 0, err
	}

	rows, err := s.Pool.Query(ctx, `
		SELECT p.id, p.name, p.revision, p.schema_version,
		       CASE WHEN jsonb_typeof(p.data->'points') = 'array'
		            THEN jsonb_array_length(p.data->'points') ELSE 0 END AS points,
		       COALESCE(p.data->'closed' = 'true'::jsonb, false) AS closed,
		       p.visibility, p.created_at, p.updated_at
		FROM projects p
		WHERE p.owner_id = $1 OR EXISTS (
			SELECT 1 FROM project_members m
			WHERE m.project_id = p.id AND m.user_id = $1
		)
		ORDER BY p.updated_at DESC
		LIMIT $2 OFFSET $3
	`, userID, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()

	out := make([]ProjectSummary, 0, limit)
	for rows.Next() {
		var p ProjectSummary
		if err := rows.Scan(
			&p.ID, &p.Name, &p.Revision, &p.SchemaVersion, &p.Points,
			&p.Closed, &p.Visibility, &p.CreatedAt, &p.UpdatedAt,
		); err != nil {
			return nil, 0, err
		}
		out = append(out, p)
	}
	return out, total, rows.Err()
}

// UpdateProject applies an optimistic-concurrency update. expectedRevision < 0
// disables the revision check (used only by internal callers).
func (s *Store) UpdateProject(
	ctx context.Context,
	id, actorID uuid.UUID,
	expectedRevision int,
	name string,
	data json.RawMessage,
	schemaVersion int,
) (Project, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return Project{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var currentRevision int
	err = tx.QueryRow(ctx, `
		SELECT p.revision
		FROM projects p
		WHERE p.id = $1 AND (
			p.owner_id = $2 OR EXISTS (
				SELECT 1 FROM project_members m
				WHERE m.project_id = p.id AND m.user_id = $2
				AND m.role IN ('owner', 'editor')
			)
		)
		FOR UPDATE
	`, id, actorID).Scan(&currentRevision)
	if errors.Is(err, pgx.ErrNoRows) {
		return Project{}, ErrNotFound
	}
	if err != nil {
		return Project{}, err
	}
	if expectedRevision >= 0 && currentRevision != expectedRevision {
		return Project{}, ErrConflict
	}

	project := Project{
		ID:            id,
		OwnerID:       &actorID,
		Name:          name,
		Data:          data,
		Revision:      currentRevision + 1,
		SchemaVersion: schemaVersion,
	}
	err = tx.QueryRow(ctx, `
		UPDATE projects
		SET name = $2, data = $3, schema_version = $4,
		    revision = revision + 1, updated_at = now()
		WHERE id = $1
		RETURNING owner_id, revision, visibility, slug, published_at, created_at, updated_at
	`, id, name, data, schemaVersion).Scan(
		&project.OwnerID,
		&project.Revision,
		&project.Visibility,
		&project.Slug,
		&project.PublishedAt,
		&project.CreatedAt,
		&project.UpdatedAt,
	)
	if err != nil {
		return Project{}, err
	}

	if err := insertProjectEvent(ctx, tx, id, actorID, project.Revision, "update"); err != nil {
		return Project{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Project{}, err
	}
	return project, nil
}

func (s *Store) DeleteProject(
	ctx context.Context,
	id, actorID uuid.UUID,
	expectedRevision int,
) error {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var currentRevision int
	err = tx.QueryRow(ctx, `
		SELECT revision FROM projects
		WHERE id = $1 AND owner_id = $2
		FOR UPDATE
	`, id, actorID).Scan(&currentRevision)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if expectedRevision >= 0 && currentRevision != expectedRevision {
		return ErrConflict
	}

	if _, err := tx.Exec(ctx, `DELETE FROM projects WHERE id = $1`, id); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func insertProjectEvent(
	ctx context.Context,
	tx pgx.Tx,
	projectID, actorID uuid.UUID,
	revision int,
	kind string,
) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO project_events (project_id, actor_id, revision, kind)
		VALUES ($1, $2, $3, $4)
	`, projectID, actorID, revision, kind)
	return err
}
