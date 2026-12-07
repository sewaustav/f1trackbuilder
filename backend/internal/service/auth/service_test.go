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
		SessionTTL:        time.Hour,
		BcryptCost:        4,
		AllowRegistration: allowRegistration,
	})
}

func TestServiceRegisterLoginLogout(t *testing.T) {
	ctx := context.Background()
	service := newTestService(t, true)

	session, err := service.Register(ctx, "Driver@Example.com", "correct-horse", "")
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	if session.Token == "" || session.User.Email != "driver@example.com" {
		t.Fatalf("unexpected session: %+v", session)
	}
	if session.User.DisplayName != "driver" {
		t.Fatalf("display name = %q, want driver", session.User.DisplayName)
	}

	user, tokenHash, err := service.Authenticate(ctx, session.Token)
	if err != nil {
		t.Fatalf("authenticate: %v", err)
	}
	if user.ID != session.User.ID || tokenHash == "" {
		t.Fatalf("unexpected authenticated user: %+v hash=%q", user, tokenHash)
	}

	login, err := service.Login(ctx, "DRIVER@example.com", "correct-horse")
	if err != nil {
		t.Fatalf("login: %v", err)
	}
	if login.User.ID != session.User.ID {
		t.Fatalf("login user = %s, want %s", login.User.ID, session.User.ID)
	}

	if err := service.Logout(ctx, tokenHash); err != nil {
		t.Fatalf("logout: %v", err)
	}
	if _, _, err := service.Authenticate(ctx, session.Token); !errors.Is(err, apperrors.ErrUnauthorized) {
		t.Fatalf("authenticate after logout error = %v, want ErrUnauthorized", err)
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
