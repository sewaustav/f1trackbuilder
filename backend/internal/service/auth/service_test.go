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

package auth

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/sewaustav/f1trackbuilder/backend/internal/apperrors"
	"github.com/sewaustav/f1trackbuilder/backend/internal/repository/memory"
)

func newTestService(t *testing.T, allowRegistration bool) *Service {
	t.Helper()
	return New(memory.New(), Config{
		AccessTTL:         time.Hour,
		RefreshTTL:        time.Hour,
		BcryptCost:        4,
		AllowRegistration: allowRegistration,
	})
}

func TestServiceRegisterLoginRefreshLogout(t *testing.T) {
	ctx := context.Background()
	service := newTestService(t, true)

	session, err := service.Register(ctx, "Driver@Example.com", "correct-horse", "")
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	if session.AccessToken == "" || session.RefreshToken == "" || session.User.Email != "driver@example.com" {
		t.Fatalf("unexpected session: %+v", session)
	}
	if session.AccessToken == session.RefreshToken {
		t.Fatal("access and refresh tokens must differ")
	}
	if session.User.DisplayName != "driver" {
		t.Fatalf("display name = %q, want driver", session.User.DisplayName)
	}

	user, tokenHash, err := service.Authenticate(ctx, session.AccessToken)
	if err != nil {
		t.Fatalf("authenticate: %v", err)
	}
	if user.ID != session.User.ID || tokenHash == "" {
		t.Fatalf("unexpected authenticated user: %+v hash=%q", user, tokenHash)
	}

	refreshed, err := service.Refresh(ctx, session.RefreshToken)
	if err != nil {
		t.Fatalf("refresh: %v", err)
	}
	if refreshed.AccessToken == "" || refreshed.AccessToken == session.AccessToken {
		t.Fatalf("refresh did not rotate access token: %+v", refreshed)
	}
	if refreshed.RefreshToken != session.RefreshToken {
		t.Fatal("refresh token should stay stable")
	}
	if refreshed.User.ID != session.User.ID {
		t.Fatalf("refresh user = %s, want %s", refreshed.User.ID, session.User.ID)
	}
	if _, _, err := service.Authenticate(ctx, session.AccessToken); !errors.Is(err, apperrors.ErrUnauthorized) {
		t.Fatalf("old access token error = %v, want ErrUnauthorized", err)
	}
	if _, _, err := service.Authenticate(ctx, refreshed.AccessToken); err != nil {
		t.Fatalf("authenticate refreshed access token: %v", err)
	}

	login, err := service.Login(ctx, "DRIVER@example.com", "correct-horse")
	if err != nil {
		t.Fatalf("login: %v", err)
	}
	if login.User.ID != session.User.ID {
		t.Fatalf("login user = %s, want %s", login.User.ID, session.User.ID)
	}

	if err := service.LogoutByRefreshToken(ctx, refreshed.RefreshToken); err != nil {
		t.Fatalf("logout: %v", err)
	}
	if _, _, err := service.Authenticate(ctx, refreshed.AccessToken); !errors.Is(err, apperrors.ErrUnauthorized) {
		t.Fatalf("authenticate after logout error = %v, want ErrUnauthorized", err)
	}
	if _, err := service.Refresh(ctx, refreshed.RefreshToken); !errors.Is(err, apperrors.ErrUnauthorized) {
		t.Fatalf("refresh after logout error = %v, want ErrUnauthorized", err)
	}

	if err := service.LogoutByAccessToken(ctx, login.AccessToken); err != nil {
		t.Fatalf("logout by access token: %v", err)
	}
	if _, _, err := service.Authenticate(ctx, login.AccessToken); !errors.Is(err, apperrors.ErrUnauthorized) {
		t.Fatalf("authenticate after access logout error = %v, want ErrUnauthorized", err)
	}

	if _, err := service.Refresh(ctx, "not-a-real-token"); !errors.Is(err, apperrors.ErrUnauthorized) {
		t.Fatalf("unknown refresh token error = %v, want ErrUnauthorized", err)
	}
}

func TestServiceAuthErrors(t *testing.T) {
	ctx := context.Background()
	service := newTestService(t, true)

	if _, err := service.Register(ctx, "nope", "correct-horse", ""); !errors.Is(err, apperrors.ErrValidation) {
		t.Fatalf("invalid email error = %v, want ErrValidation", err)
	}
	if _, err := service.Register(ctx, "a@b.com", "short", ""); !errors.Is(err, apperrors.ErrValidation) {
		t.Fatalf("weak password error = %v, want ErrValidation", err)
	}
	if _, err := service.Register(ctx, "a@b.com", "correct-horse", ""); err != nil {
		t.Fatalf("register: %v", err)
	}
	if _, err := service.Register(ctx, "A@B.com", "correct-horse", ""); !errors.Is(err, apperrors.ErrConflict) {
		t.Fatalf("duplicate register error = %v, want ErrConflict", err)
	}
	if _, err := service.Login(ctx, "a@b.com", "wrong-password"); !errors.Is(err, apperrors.ErrUnauthorized) {
		t.Fatalf("wrong password error = %v, want ErrUnauthorized", err)
	}
	if _, err := service.Login(ctx, "ghost@example.com", "correct-horse"); !errors.Is(err, apperrors.ErrUnauthorized) {
		t.Fatalf("unknown user error = %v, want ErrUnauthorized", err)
	}

	disabled := newTestService(t, false)
	if _, err := disabled.Register(ctx, "a@b.com", "correct-horse", ""); !errors.Is(err, apperrors.ErrForbidden) {
		t.Fatalf("disabled register error = %v, want ErrForbidden", err)
	}
}
