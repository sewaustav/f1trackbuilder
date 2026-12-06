package store

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

type User struct {
	ID          uuid.UUID `json:"id"`
	Email       string    `json:"email"`
	DisplayName string    `json:"displayName"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

type Credential struct {
	User       User
	SecretHash string
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}

// CreateUserWithPassword creates a user and its password identity in one
// transaction. Email must already be normalized by the caller.
func (s *Store) CreateUserWithPassword(
	ctx context.Context,
	email, displayName, secretHash string,
) (User, error) {
	user := User{ID: uuid.New(), Email: email, DisplayName: displayName}

	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return User{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	err = tx.QueryRow(ctx, `
		INSERT INTO users (id, email, display_name)
		VALUES ($1, $2, $3)
		RETURNING created_at, updated_at
	`, user.ID, user.Email, user.DisplayName).Scan(&user.CreatedAt, &user.UpdatedAt)
	if err != nil {
		if isUniqueViolation(err) {
			return User{}, ErrConflict
		}
		return User{}, err
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO user_identities
			(id, user_id, provider, provider_subject, email, secret_hash)
		VALUES ($1, $2, 'password', $3, $3, $4)
	`, uuid.New(), user.ID, email, secretHash); err != nil {
		if isUniqueViolation(err) {
			return User{}, ErrConflict
		}
		return User{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return User{}, err
	}
	return user, nil
}

// GetPasswordCredential loads a password identity by normalized email.
func (s *Store) GetPasswordCredential(ctx context.Context, email string) (Credential, error) {
	var credential Credential
	err := s.Pool.QueryRow(ctx, `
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
		return Credential{}, ErrNotFound
	}
	return credential, err
}

// GetOrCreateOAuthUser resolves an external identity to a local user.
//
// Lookup order:
//  1. an existing (provider, subject) identity;
//  2. an existing user with the same verified email (account linking);
//  3. a brand-new user.
//
// The transaction keeps step 2/3 race-safe and retries once if two callbacks
// for the same identity arrive concurrently.
func (s *Store) GetOrCreateOAuthUser(
	ctx context.Context,
	provider, subject, email, displayName string,
) (User, error) {
	if strings.TrimSpace(email) == "" {
		return User{}, errors.New("oauth email is required")
	}
	user, err := s.oauthUserBySubject(ctx, provider, subject)
	if err == nil {
		return user, nil
	}
	if !errors.Is(err, ErrNotFound) {
		return User{}, err
	}

	for attempt := 0; attempt < 2; attempt++ {
		user, err = s.createOrLinkOAuthUser(ctx, provider, subject, email, displayName)
		if err == nil {
			return user, nil
		}
		if errors.Is(err, ErrConflict) && attempt == 0 {
			// A concurrent callback inserted the identity first; read it back.
			if user, lookupErr := s.oauthUserBySubject(ctx, provider, subject); lookupErr == nil {
				return user, nil
			}
		} else {
			return User{}, err
		}
	}
	return User{}, ErrConflict
}

func (s *Store) oauthUserBySubject(ctx context.Context, provider, subject string) (User, error) {
	var user User
	err := s.Pool.QueryRow(ctx, `
		SELECT u.id, u.email, u.display_name, u.created_at, u.updated_at
		FROM user_identities i
		JOIN users u ON u.id = i.user_id
		WHERE i.provider = $1 AND i.provider_subject = $2
	`, provider, subject).Scan(&user.ID, &user.Email, &user.DisplayName, &user.CreatedAt, &user.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrNotFound
	}
	return user, err
}

func (s *Store) createOrLinkOAuthUser(
	ctx context.Context,
	provider, subject, email, displayName string,
) (User, error) {
	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return User{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var user User
	err = tx.QueryRow(ctx, `
		SELECT id, email, display_name, created_at, updated_at
		FROM users
		WHERE lower(email) = lower($1)
	`, email).Scan(&user.ID, &user.Email, &user.DisplayName, &user.CreatedAt, &user.UpdatedAt)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		user = User{
			ID:          uuid.New(),
			Email:       email,
			DisplayName: displayName,
		}
		if user.DisplayName == "" {
			user.DisplayName = email
		}
		if err := tx.QueryRow(ctx, `
			INSERT INTO users (id, email, display_name)
			VALUES ($1, $2, $3)
			RETURNING created_at, updated_at
		`, user.ID, user.Email, user.DisplayName).Scan(&user.CreatedAt, &user.UpdatedAt); err != nil {
			if isUniqueViolation(err) {
				return User{}, ErrConflict
			}
			return User{}, err
		}
	case err != nil:
		return User{}, err
	}

	if _, err := tx.Exec(ctx, `
		INSERT INTO user_identities (id, user_id, provider, provider_subject, email)
		VALUES ($1, $2, $3, $4, $5)
	`, uuid.New(), user.ID, provider, subject, email); err != nil {
		if isUniqueViolation(err) {
			return User{}, ErrConflict
		}
		return User{}, err
	}

	if err := tx.Commit(ctx); err != nil {
		return User{}, err
	}
	return user, nil
}

func (s *Store) GetUser(ctx context.Context, id uuid.UUID) (User, error) {
	var user User
	err := s.Pool.QueryRow(ctx, `
		SELECT id, email, display_name, created_at, updated_at
		FROM users WHERE id = $1
	`, id).Scan(&user.ID, &user.Email, &user.DisplayName, &user.CreatedAt, &user.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrNotFound
	}
	return user, err
}

func (s *Store) CreateSession(
	ctx context.Context,
	tokenHash string,
	userID uuid.UUID,
	expiresAt time.Time,
) error {
	_, err := s.Pool.Exec(ctx, `
		INSERT INTO sessions (token_hash, user_id, expires_at)
		VALUES ($1, $2, $3)
	`, tokenHash, userID, expiresAt)
	return err
}

// GetSessionUser resolves a non-expired session to its user.
func (s *Store) GetSessionUser(ctx context.Context, tokenHash string) (User, error) {
	var user User
	err := s.Pool.QueryRow(ctx, `
		SELECT u.id, u.email, u.display_name, u.created_at, u.updated_at
		FROM sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now()
	`, tokenHash).Scan(&user.ID, &user.Email, &user.DisplayName, &user.CreatedAt, &user.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return User{}, ErrNotFound
	}
	return user, err
}

func (s *Store) TouchSession(ctx context.Context, tokenHash string) error {
	_, err := s.Pool.Exec(ctx, `
		UPDATE sessions SET last_seen_at = now() WHERE token_hash = $1
	`, tokenHash)
	return err
}

func (s *Store) DeleteSession(ctx context.Context, tokenHash string) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM sessions WHERE token_hash = $1`, tokenHash)
	return err
}

func (s *Store) DeleteExpiredSessions(ctx context.Context) error {
	_, err := s.Pool.Exec(ctx, `DELETE FROM sessions WHERE expires_at <= now()`)
	return err
}
