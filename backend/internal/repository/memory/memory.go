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

// Package memory provides an in-memory repository.Store for tests.
package memory

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"github.com/sewaustav/f1trackbuilder/backend/internal/apperrors"
	"github.com/sewaustav/f1trackbuilder/backend/internal/model"
	"github.com/sewaustav/f1trackbuilder/backend/internal/repository"
)

type session struct {
	userID           uuid.UUID
	accessTokenHash  string
	refreshExpiresAt time.Time
	accessExpiresAt  time.Time
}

type Store struct {
	mu          sync.Mutex
	users       map[uuid.UUID]model.User
	credentials map[string]model.Credential
	identities  map[string]uuid.UUID
	sessions    map[string]session // refresh token hash -> session
	accessIndex map[string]string  // access token hash -> refresh token hash
	projects    map[uuid.UUID]model.Project
	members     map[uuid.UUID]map[uuid.UUID]string
	events      []string
}

func New() *Store {
	return &Store{
		users:       make(map[uuid.UUID]model.User),
		credentials: make(map[string]model.Credential),
		identities:  make(map[string]uuid.UUID),
		sessions:    make(map[string]session),
		accessIndex: make(map[string]string),
		projects:    make(map[uuid.UUID]model.Project),
		members:     make(map[uuid.UUID]map[uuid.UUID]string),
	}
}

func (s *Store) Ping(context.Context) error { return nil }

func (s *Store) Repos() repository.Repos { return s.repos() }

func (s *Store) repos() repository.Repos {
	return repository.Repos{
		Projects:       s,
		Users:          s,
		Sessions:       s,
		ElevationCache: s,
	}
}

func (s *Store) WithTx(_ context.Context, fn func(repository.Repos) error) error {
	return fn(s.repos())
}

func (s *Store) CreateProject(
	_ context.Context,
	ownerID, id uuid.UUID,
	name string,
	data json.RawMessage,
	schemaVersion int,
) (model.Project, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if id == uuid.Nil {
		id = uuid.New()
	}
	if _, exists := s.projects[id]; exists {
		return model.Project{}, apperrors.ErrConflict
	}
	now := time.Now().UTC()
	owner := ownerID
	project := model.Project{
		ID:            id,
		OwnerID:       &owner,
		Name:          name,
		Data:          append(json.RawMessage(nil), data...),
		Revision:      1,
		SchemaVersion: schemaVersion,
		Visibility:    "private",
		CreatedAt:     now,
		UpdatedAt:     now,
	}
	s.projects[id] = project
	return project, nil
}

func (s *Store) GetProjectForUser(
	_ context.Context,
	id, userID uuid.UUID,
	_ bool,
) (model.Project, string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	project, exists := s.projects[id]
	if !exists {
		return model.Project{}, "", apperrors.ErrNotFound
	}
	role := ""
	if project.OwnerID != nil && *project.OwnerID == userID {
		role = model.RoleOwner
	} else if memberRole, ok := s.members[id][userID]; ok {
		role = memberRole
	}
	if role == "" {
		return model.Project{}, "", apperrors.ErrNotFound
	}
	return project, role, nil
}

func (s *Store) ListProjectSummaries(
	_ context.Context,
	userID uuid.UUID,
	limit, offset int,
) ([]model.ProjectSummary, int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	all := make([]model.ProjectSummary, 0, len(s.projects))
	for id, project := range s.projects {
		role := ""
		if project.OwnerID != nil && *project.OwnerID == userID {
			role = model.RoleOwner
		} else if memberRole, ok := s.members[id][userID]; ok {
			role = memberRole
		}
		if role == "" {
			continue
		}
		all = append(all, summarize(project))
	}
	sort.Slice(all, func(i, j int) bool {
		return all[i].UpdatedAt.After(all[j].UpdatedAt)
	})

	total := len(all)
	if offset >= total {
		return []model.ProjectSummary{}, total, nil
	}
	all = all[offset:]
	if limit > 0 && limit < len(all) {
		all = all[:limit]
	}
	return all, total, nil
}

func (s *Store) UpdateProject(
	_ context.Context,
	id uuid.UUID,
	name string,
	data json.RawMessage,
	schemaVersion int,
) (model.Project, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	project, exists := s.projects[id]
	if !exists {
		return model.Project{}, apperrors.ErrNotFound
	}
	project.Name = name
	project.Data = append(json.RawMessage(nil), data...)
	project.SchemaVersion = schemaVersion
	project.Revision++
	project.UpdatedAt = time.Now().UTC()
	s.projects[id] = project
	return project, nil
}

func (s *Store) DeleteProject(_ context.Context, id uuid.UUID) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.projects[id]; !exists {
		return apperrors.ErrNotFound
	}
	delete(s.projects, id)
	delete(s.members, id)
	return nil
}

func (s *Store) InsertProjectEvent(
	_ context.Context,
	projectID, _ uuid.UUID,
	revision int,
	kind string,
) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.events = append(s.events, fmt.Sprintf("%s:%s:%d:%s", kind, projectID, revision, time.Now().UTC().Format(time.RFC3339Nano)))
	return nil
}

func (s *Store) CreateUser(_ context.Context, email, displayName string) (model.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := strings.ToLower(email)
	if _, exists := s.credentials[key]; exists {
		return model.User{}, apperrors.ErrConflict
	}
	now := time.Now().UTC()
	user := model.User{
		ID:          uuid.New(),
		Email:       email,
		DisplayName: displayName,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	s.users[user.ID] = user
	return user, nil
}

func (s *Store) CreatePasswordIdentity(
	_ context.Context,
	userID uuid.UUID,
	email, secretHash string,
) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := strings.ToLower(email)
	if _, exists := s.credentials[key]; exists {
		return apperrors.ErrConflict
	}
	user, exists := s.users[userID]
	if !exists {
		return apperrors.ErrNotFound
	}
	s.credentials[key] = model.Credential{User: user, SecretHash: secretHash}
	s.identities["password|"+key] = userID
	return nil
}

func (s *Store) GetPasswordCredential(_ context.Context, email string) (model.Credential, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	credential, exists := s.credentials[strings.ToLower(email)]
	if !exists {
		return model.Credential{}, apperrors.ErrNotFound
	}
	return credential, nil
}

func (s *Store) GetUserByID(_ context.Context, id uuid.UUID) (model.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	user, exists := s.users[id]
	if !exists {
		return model.User{}, apperrors.ErrNotFound
	}
	return user, nil
}

func (s *Store) GetUserByProviderSubject(
	_ context.Context,
	provider, subject string,
) (model.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	userID, exists := s.identities[strings.ToLower(provider)+"|"+subject]
	if !exists {
		return model.User{}, apperrors.ErrNotFound
	}
	return s.users[userID], nil
}

func (s *Store) GetUserByEmail(_ context.Context, email string) (model.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	credential, exists := s.credentials[strings.ToLower(email)]
	if !exists {
		return model.User{}, apperrors.ErrNotFound
	}
	return credential.User, nil
}

func (s *Store) CreateIdentity(
	_ context.Context,
	userID uuid.UUID,
	provider, subject, email string,
) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := strings.ToLower(provider) + "|" + subject
	if _, exists := s.identities[key]; exists {
		return apperrors.ErrConflict
	}
	user, exists := s.users[userID]
	if !exists {
		return apperrors.ErrNotFound
	}
	s.identities[key] = userID
	if email != "" {
		s.credentials[strings.ToLower(email)] = model.Credential{User: user}
	}
	return nil
}

func (s *Store) CreateSession(
	_ context.Context,
	refreshTokenHash, accessTokenHash string,
	userID uuid.UUID,
	refreshExpiresAt, accessExpiresAt time.Time,
) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sessions[refreshTokenHash] = session{
		userID:           userID,
		accessTokenHash:  accessTokenHash,
		refreshExpiresAt: refreshExpiresAt,
		accessExpiresAt:  accessExpiresAt,
	}
	s.accessIndex[accessTokenHash] = refreshTokenHash
	return nil
}

func (s *Store) GetSessionUserByAccessToken(
	_ context.Context,
	accessTokenHash string,
) (model.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	refreshTokenHash, exists := s.accessIndex[accessTokenHash]
	if !exists {
		return model.User{}, apperrors.ErrNotFound
	}
	sess, exists := s.sessions[refreshTokenHash]
	if !exists || !sess.accessExpiresAt.After(time.Now()) {
		return model.User{}, apperrors.ErrNotFound
	}
	user, exists := s.users[sess.userID]
	if !exists {
		return model.User{}, apperrors.ErrNotFound
	}
	return user, nil
}

func (s *Store) TouchSession(context.Context, string) error { return nil }

func (s *Store) RotateAccessToken(
	_ context.Context,
	refreshTokenHash, accessTokenHash string,
	refreshExpiresAt, accessExpiresAt time.Time,
) (model.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	sess, exists := s.sessions[refreshTokenHash]
	if !exists || !sess.refreshExpiresAt.After(time.Now()) {
		return model.User{}, apperrors.ErrNotFound
	}
	user, exists := s.users[sess.userID]
	if !exists {
		return model.User{}, apperrors.ErrNotFound
	}
	delete(s.accessIndex, sess.accessTokenHash)
	sess.accessTokenHash = accessTokenHash
	sess.accessExpiresAt = accessExpiresAt
	sess.refreshExpiresAt = refreshExpiresAt
	s.sessions[refreshTokenHash] = sess
	s.accessIndex[accessTokenHash] = refreshTokenHash
	return user, nil
}

func (s *Store) DeleteSessionByAccessToken(_ context.Context, accessTokenHash string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	refreshTokenHash, exists := s.accessIndex[accessTokenHash]
	if !exists {
		return nil
	}
	delete(s.accessIndex, accessTokenHash)
	delete(s.sessions, refreshTokenHash)
	return nil
}

func (s *Store) DeleteSessionByRefreshToken(_ context.Context, refreshTokenHash string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	sess, exists := s.sessions[refreshTokenHash]
	if !exists {
		return nil
	}
	delete(s.accessIndex, sess.accessTokenHash)
	delete(s.sessions, refreshTokenHash)
	return nil
}

func (s *Store) DeleteExpiredSessions(context.Context) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	for refreshTokenHash, sess := range s.sessions {
		if !sess.refreshExpiresAt.After(now) {
			delete(s.accessIndex, sess.accessTokenHash)
			delete(s.sessions, refreshTokenHash)
		}
	}
	return nil
}

func (s *Store) GetTiles(context.Context, []string) (map[string]repository.CachedTile, error) {
	return map[string]repository.CachedTile{}, nil
}

func (s *Store) PutTiles(context.Context, string, map[string][]byte) error { return nil }

func summarize(project model.Project) model.ProjectSummary {
	var parsed struct {
		Points []json.RawMessage `json:"points"`
		Closed bool              `json:"closed"`
	}
	_ = json.Unmarshal(project.Data, &parsed)
	return model.ProjectSummary{
		ID:            project.ID,
		Name:          project.Name,
		Revision:      project.Revision,
		SchemaVersion: project.SchemaVersion,
		Points:        len(parsed.Points),
		Closed:        parsed.Closed,
		Visibility:    project.Visibility,
		CreatedAt:     project.CreatedAt,
		UpdatedAt:     project.UpdatedAt,
	}
}
