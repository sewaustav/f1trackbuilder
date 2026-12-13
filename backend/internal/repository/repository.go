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

// Package repository defines persistence interfaces consumed by services.
//
// The concrete PostgreSQL implementation lives in repository/postgres. Every
// method uses the querier bound to the repository instance, so the same code
// works on the pool and inside a transaction.
package repository

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"

	"github.com/sewaustav/f1trackbuilder/backend/internal/model"
)

// Store is the transaction-capable repository aggregate passed to services.
type Store interface {
	Repos() Repos
	WithTx(ctx context.Context, fn func(Repos) error) error
	Ping(ctx context.Context) error
}

// Repos groups the repositories available inside and outside a transaction.
type Repos struct {
	Projects       ProjectRepository
	Users          UserRepository
	Sessions       SessionRepository
	ElevationCache ElevationCacheRepository
}

type ProjectRepository interface {
	CreateProject(
		ctx context.Context,
		ownerID, id uuid.UUID,
		name string,
		data json.RawMessage,
		schemaVersion int,
	) (model.Project, error)
	// GetProjectForUser returns the project with the caller's role. forUpdate
	// locks the row for the duration of the surrounding transaction.
	GetProjectForUser(
		ctx context.Context,
		id, userID uuid.UUID,
		forUpdate bool,
	) (model.Project, string, error)
	ListProjectSummaries(
		ctx context.Context,
		userID uuid.UUID,
		limit, offset int,
	) ([]model.ProjectSummary, int, error)
	UpdateProject(
		ctx context.Context,
		id uuid.UUID,
		name string,
		data json.RawMessage,
		schemaVersion int,
	) (model.Project, error)
	DeleteProject(ctx context.Context, id uuid.UUID) error
	InsertProjectEvent(
		ctx context.Context,
		projectID, actorID uuid.UUID,
		revision int,
		kind string,
	) error
}

type UserRepository interface {
	CreateUser(ctx context.Context, email, displayName string) (model.User, error)
	CreatePasswordIdentity(ctx context.Context, userID uuid.UUID, email, secretHash string) error
	GetPasswordCredential(ctx context.Context, email string) (model.Credential, error)
	GetUserByID(ctx context.Context, id uuid.UUID) (model.User, error)
	GetUserByProviderSubject(ctx context.Context, provider, subject string) (model.User, error)
	GetUserByEmail(ctx context.Context, email string) (model.User, error)
	CreateIdentity(ctx context.Context, userID uuid.UUID, provider, subject, email string) error
}

type SessionRepository interface {
	CreateSession(
		ctx context.Context,
		refreshTokenHash, accessTokenHash string,
		userID uuid.UUID,
		refreshExpiresAt, accessExpiresAt time.Time,
	) error
	GetSessionUserByAccessToken(ctx context.Context, accessTokenHash string) (model.User, error)
	TouchSession(ctx context.Context, accessTokenHash string) error
	// RotateAccessToken replaces the access token of a refresh session and
	// slides the refresh expiry. It returns ErrNotFound for an unknown or
	// expired refresh token.
	RotateAccessToken(
		ctx context.Context,
		refreshTokenHash, accessTokenHash string,
		refreshExpiresAt, accessExpiresAt time.Time,
	) (model.User, error)
	DeleteSessionByAccessToken(ctx context.Context, accessTokenHash string) error
	DeleteSessionByRefreshToken(ctx context.Context, refreshTokenHash string) error
	DeleteExpiredSessions(ctx context.Context) error
}

type CachedTile struct {
	Payload   []byte
	FetchedAt time.Time
}

type ElevationCacheRepository interface {
	GetTiles(ctx context.Context, keys []string) (map[string]CachedTile, error)
	PutTiles(ctx context.Context, provider string, tiles map[string][]byte) error
}
