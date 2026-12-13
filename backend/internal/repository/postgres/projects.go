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

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/sewaustav/f1trackbuilder/backend/internal/apperrors"
	"github.com/sewaustav/f1trackbuilder/backend/internal/model"
)

func (db *DB) CreateProject(
	ctx context.Context,
	ownerID, id uuid.UUID,
	name string,
	data json.RawMessage,
	schemaVersion int,
) (model.Project, error) {
	if id == uuid.Nil {
		id = uuid.New()
	}
	project := model.Project{
		ID:            id,
		OwnerID:       &ownerID,
		Name:          name,
		Data:          data,
		Revision:      1,
		SchemaVersion: schemaVersion,
		Visibility:    "private",
	}
	err := db.q.QueryRow(ctx, `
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
			return model.Project{}, apperrors.ErrConflict
		}
		return model.Project{}, err
	}
	return project, nil
}

func (db *DB) GetProjectForUser(
	ctx context.Context,
	id, userID uuid.UUID,
	forUpdate bool,
) (model.Project, string, error) {
	query := `
		SELECT p.id, p.owner_id, p.name, p.data, p.revision, p.schema_version,
		       p.visibility, p.slug, p.published_at, p.created_at, p.updated_at,
		       CASE WHEN p.owner_id = $2 THEN 'owner'
		            ELSE COALESCE(m.role, '') END AS role
		FROM projects p
		LEFT JOIN project_members m
		       ON m.project_id = p.id AND m.user_id = $2
		WHERE p.id = $1 AND (p.owner_id = $2 OR m.user_id IS NOT NULL)
	`
	if forUpdate {
		query += ` FOR UPDATE OF p`
	}

	var (
		project model.Project
		role    string
	)
	err := db.q.QueryRow(ctx, query, id, userID).Scan(
		&project.ID,
		&project.OwnerID,
		&project.Name,
		&project.Data,
		&project.Revision,
		&project.SchemaVersion,
		&project.Visibility,
		&project.Slug,
		&project.PublishedAt,
		&project.CreatedAt,
		&project.UpdatedAt,
		&role,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.Project{}, "", apperrors.ErrNotFound
	}
	if err != nil {
		return model.Project{}, "", err
	}
	if role == "" {
		return model.Project{}, "", apperrors.ErrNotFound
	}
	return project, role, nil
}

func (db *DB) ListProjectSummaries(
	ctx context.Context,
	userID uuid.UUID,
	limit, offset int,
) ([]model.ProjectSummary, int, error) {
	var total int
	if err := db.q.QueryRow(ctx, `
		SELECT count(*)
		FROM projects p
		WHERE p.owner_id = $1 OR EXISTS (
			SELECT 1 FROM project_members m
			WHERE m.project_id = p.id AND m.user_id = $1
		)
	`, userID).Scan(&total); err != nil {
		return nil, 0, err
	}

	rows, err := db.q.Query(ctx, `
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

	out := make([]model.ProjectSummary, 0, limit)
	for rows.Next() {
		var summary model.ProjectSummary
		if err := rows.Scan(
			&summary.ID,
			&summary.Name,
			&summary.Revision,
			&summary.SchemaVersion,
			&summary.Points,
			&summary.Closed,
			&summary.Visibility,
			&summary.CreatedAt,
			&summary.UpdatedAt,
		); err != nil {
			return nil, 0, err
		}
		out = append(out, summary)
	}
	return out, total, rows.Err()
}

func (db *DB) UpdateProject(
	ctx context.Context,
	id uuid.UUID,
	name string,
	data json.RawMessage,
	schemaVersion int,
) (model.Project, error) {
	project := model.Project{ID: id, Data: data}
	err := db.q.QueryRow(ctx, `
		UPDATE projects
		SET name = $2, data = $3, schema_version = $4,
		    revision = revision + 1, updated_at = now()
		WHERE id = $1
		RETURNING owner_id, name, revision, schema_version,
		          visibility, slug, published_at, created_at, updated_at
	`, id, name, data, schemaVersion).Scan(
		&project.OwnerID,
		&project.Name,
		&project.Revision,
		&project.SchemaVersion,
		&project.Visibility,
		&project.Slug,
		&project.PublishedAt,
		&project.CreatedAt,
		&project.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.Project{}, apperrors.ErrNotFound
	}
	if err != nil {
		return model.Project{}, err
	}
	return project, nil
}

func (db *DB) DeleteProject(ctx context.Context, id uuid.UUID) error {
	tag, err := db.q.Exec(ctx, `DELETE FROM projects WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return apperrors.ErrNotFound
	}
	return nil
}

func (db *DB) InsertProjectEvent(
	ctx context.Context,
	projectID, actorID uuid.UUID,
	revision int,
	kind string,
) error {
	_, err := db.q.Exec(ctx, `
		INSERT INTO project_events (project_id, actor_id, revision, kind)
		VALUES ($1, $2, $3, $4)
	`, projectID, actorID, revision, kind)
	return err
}
