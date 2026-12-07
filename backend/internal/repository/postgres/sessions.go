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

func (db *DB) CreateSession(
	ctx context.Context,
	tokenHash string,
	userID uuid.UUID,
	expiresAt time.Time,
) error {
	_, err := db.q.Exec(ctx, `
		INSERT INTO sessions (token_hash, user_id, expires_at)
		VALUES ($1, $2, $3)
	`, tokenHash, userID, expiresAt)
	return err
}

func (db *DB) GetSessionUser(ctx context.Context, tokenHash string) (model.User, error) {
	var user model.User
	err := db.q.QueryRow(ctx, `
		SELECT u.id, u.email, u.display_name, u.created_at, u.updated_at
		FROM sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now()
	`, tokenHash).Scan(&user.ID, &user.Email, &user.DisplayName, &user.CreatedAt, &user.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return model.User{}, apperrors.ErrNotFound
	}
	return user, err
}

func (db *DB) TouchSession(ctx context.Context, tokenHash string) error {
	_, err := db.q.Exec(ctx, `
		UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1
	`, tokenHash)
	return err
}

func (db *DB) DeleteSession(ctx context.Context, tokenHash string) error {
	_, err := db.q.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, tokenHash)
	return err
}

func (db *DB) DeleteExpiredSessions(ctx context.Context) error {
	_, err := db.q.Exec(ctx, `DELETE FROM sessions WHERE expires_at <= now()`)
	return err
}
