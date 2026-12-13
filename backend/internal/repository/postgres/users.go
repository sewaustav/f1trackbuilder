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

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/sewaustav/f1trackbuilder/backend/internal/apperrors"
	"github.com/sewaustav/f1trackbuilder/backend/internal/model"
)

func (db *DB) CreateUser(ctx context.Context, email, displayName string) (model.User, error) {
	user := model.User{
		ID:          uuid.New(),
		Email:       email,
		DisplayName: displayName,
	}
	err := db.q.QueryRow(ctx, `
		INSERT INTO users (id, email, display_name)
		VALUES ($1, $2, $3)
		RETURNING created_at, updated_at
	`, user.ID, user.Email, user.DisplayName).Scan(&user.CreatedAt, &user.UpdatedAt)
	if err != nil {
		if isUniqueViolation(err) {
			return model.User{}, apperrors.ErrConflict
		}
		return model.User{}, err
	}
	return user, nil
}

func (db *DB) CreatePasswordIdentity(
	ctx context.Context,
	userID uuid.UUID,
	email, secretHash string,
) error {
	_, err := db.q.Exec(ctx, `
		INSERT INTO user_identities
			(id, user_id, provider, provider_subject, email, secret_hash)
		VALUES ($1, $2, 'password', $3, $3, $4)
	`, uuid.New(), userID, email, secretHash)
	if isUniqueViolation(err) {
		return apperrors.ErrConflict
	}
	return err
}

func (db *DB) GetPasswordCredential(ctx context.Context, email string) (model.Credential, error) {
	var credential model.Credential
	err := db.q.QueryRow(ctx, `
		SELECT u.id, u.email, u.display_name, u.created_at, u.updated_at, i.secret_hash
		FROM user_identities i
		JOIN users u ON u.id = i.user_id
		WHERE i.provider = 'password' AND i.provider_subject = $1
	`, email).Scan(
		&credential.User.ID,
		&credential.User.Email,
		&credential.User.DisplayName,
		&credential.User.CreatedAt,
		&credential.User.UpdatedAt,
		&credential.SecretHash,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.Credential{}, apperrors.ErrNotFound
	}
	return credential, err
}

func (db *DB) GetUserByID(ctx context.Context, id uuid.UUID) (model.User, error) {
	var user model.User
	err := db.q.QueryRow(ctx, `
		SELECT id, email, display_name, created_at, updated_at
		FROM users WHERE id = $1
	`, id).Scan(&user.ID, &user.Email, &user.DisplayName, &user.CreatedAt, &user.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.User{}, apperrors.ErrNotFound
	}
	return user, err
}

func (db *DB) GetUserByProviderSubject(
	ctx context.Context,
	provider, subject string,
) (model.User, error) {
	var user model.User
	err := db.q.QueryRow(ctx, `
		SELECT u.id, u.email, u.display_name, u.created_at, u.updated_at
		FROM user_identities i
		JOIN users u ON u.id = i.user_id
		WHERE i.provider = $1 AND i.provider_subject = $2
	`, provider, subject).Scan(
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

func (db *DB) GetUserByEmail(ctx context.Context, email string) (model.User, error) {
	var user model.User
	err := db.q.QueryRow(ctx, `
		SELECT id, email, display_name, created_at, updated_at
		FROM users
		WHERE lower(email) = lower($1)
	`, email).Scan(&user.ID, &user.Email, &user.DisplayName, &user.CreatedAt, &user.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.User{}, apperrors.ErrNotFound
	}
	return user, err
}

func (db *DB) CreateIdentity(
	ctx context.Context,
	userID uuid.UUID,
	provider, subject, email string,
) error {
	_, err := db.q.Exec(ctx, `
		INSERT INTO user_identities (id, user_id, provider, provider_subject, email)
		VALUES ($1, $2, $3, $4, $5)
	`, uuid.New(), userID, provider, subject, email)
	if isUniqueViolation(err) {
		return apperrors.ErrConflict
	}
	return err
}
