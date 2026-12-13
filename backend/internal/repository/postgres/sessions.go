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
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/sewaustav/f1trackbuilder/backend/internal/apperrors"
	"github.com/sewaustav/f1trackbuilder/backend/internal/model"
)

// CreateSession stores one refresh session and its first access token. Both
// arguments are already hashed by the service layer.
func (db *DB) CreateSession(
	ctx context.Context,
	refreshTokenHash, accessTokenHash string,
	userID uuid.UUID,
	refreshExpiresAt, accessExpiresAt time.Time,
) error {
	_, err := db.q.Exec(ctx, `
		INSERT INTO sessions (
			refresh_token_hash, access_token_hash, user_id,
			refresh_expires_at, access_expires_at
		)
		VALUES ($1, $2, $3, $4, $5)
	`, refreshTokenHash, accessTokenHash, userID, refreshExpiresAt, accessExpiresAt)
	return err
}

func (db *DB) GetSessionUserByAccessToken(
	ctx context.Context,
	accessTokenHash string,
) (model.User, error) {
	var user model.User
	err := db.q.QueryRow(ctx, `
		SELECT u.id, u.email, u.display_name, u.created_at, u.updated_at
		FROM sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.access_token_hash = $1 AND s.access_expires_at > now()
	`, accessTokenHash).Scan(&user.ID, &user.Email, &user.DisplayName, &user.CreatedAt, &user.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.User{}, apperrors.ErrNotFound
	}
	return user, err
}

func (db *DB) TouchSession(ctx context.Context, accessTokenHash string) error {
	_, err := db.q.Exec(ctx, `
		UPDATE sessions SET last_seen_at = now() WHERE access_token_hash = $1
	`, accessTokenHash)
	return err
}

func (db *DB) RotateAccessToken(
	ctx context.Context,
	refreshTokenHash, accessTokenHash string,
	refreshExpiresAt, accessExpiresAt time.Time,
) (model.User, error) {
	var user model.User
	err := db.q.QueryRow(ctx, `
		UPDATE sessions s
		SET access_token_hash = $2,
		    access_expires_at = $3,
		    refresh_expires_at = $4,
		    last_seen_at = now()
		FROM users u
		WHERE s.refresh_token_hash = $1
		  AND s.refresh_expires_at > now()
		  AND u.id = s.user_id
		RETURNING u.id, u.email, u.display_name, u.created_at, u.updated_at
	`, refreshTokenHash, accessTokenHash, accessExpiresAt, refreshExpiresAt).Scan(
		&user.ID,
		&user.Email,
		&user.DisplayName,
		&user.CreatedAt,
		&user.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.User{}, apperrors.ErrNotFound
	}
	return user, err
}

func (db *DB) DeleteSessionByAccessToken(ctx context.Context, accessTokenHash string) error {
	_, err := db.q.Exec(ctx, `DELETE FROM sessions WHERE access_token_hash = $1`, accessTokenHash)
	return err
}

func (db *DB) DeleteSessionByRefreshToken(ctx context.Context, refreshTokenHash string) error {
	_, err := db.q.Exec(ctx, `DELETE FROM sessions WHERE refresh_token_hash = $1`, refreshTokenHash)
	return err
}

func (db *DB) DeleteExpiredSessions(ctx context.Context) error {
	_, err := db.q.Exec(ctx, `DELETE FROM sessions WHERE refresh_expires_at <= now()`)
	return err
}
