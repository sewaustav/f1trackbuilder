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

// Package auth implements registration, login, sessions and OAuth account
// linking. Transport handlers only translate these calls to HTTP.
package auth

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/sewaustav/f1trackbuilder/backend/internal/apperrors"
	authpkg "github.com/sewaustav/f1trackbuilder/backend/internal/auth"
	"github.com/sewaustav/f1trackbuilder/backend/internal/model"
	"github.com/sewaustav/f1trackbuilder/backend/internal/repository"
)

const sessionCleanupInterval = 6 * time.Hour

type Config struct {
	AccessTTL         time.Duration
	RefreshTTL        time.Duration
	BcryptCost        int
	AllowRegistration bool
	OAuth             *authpkg.OAuthRegistry
}

type Service struct {
	repo repository.Store
	cfg  Config
}

func New(repo repository.Store, cfg Config) *Service {
	if cfg.AccessTTL <= 0 {
		cfg.AccessTTL = time.Hour
	}
	if cfg.RefreshTTL <= 0 {
		cfg.RefreshTTL = 30 * 24 * time.Hour
	}
	if cfg.OAuth == nil {
		cfg.OAuth = authpkg.NewOAuthRegistry(nil)
	}
	return &Service{repo: repo, cfg: cfg}
}

// Session is the token pair returned by register, login, OAuth and refresh.
// Only the access token is sent as a bearer credential; the refresh token is
// exchanged for a new access token when the short-lived one expires.
type Session struct {
	AccessToken      string     `json:"accessToken"`
	AccessExpiresAt  time.Time  `json:"accessExpiresAt"`
	RefreshToken     string     `json:"refreshToken"`
	RefreshExpiresAt time.Time  `json:"refreshExpiresAt"`
	User             model.User `json:"user"`
}

func (s *Service) Register(
	ctx context.Context,
	email, password, displayName string,
) (Session, error) {
	if !s.cfg.AllowRegistration {
		return Session{}, apperrors.New(
			apperrors.ErrForbidden, "registration_disabled", "registration is disabled",
		)
	}

	email = authpkg.NormalizeEmail(email)
	if err := authpkg.ValidateEmail(email); err != nil {
		return Session{}, apperrors.New(apperrors.ErrValidation, "invalid_email", err.Error())
	}
	if err := authpkg.ValidatePassword(password); err != nil {
		return Session{}, apperrors.New(apperrors.ErrValidation, "weak_password", err.Error())
	}

	displayName = strings.TrimSpace(displayName)
	if displayName == "" {
		displayName = defaultDisplayName(email)
	}
	if len(displayName) > 80 {
		return Session{}, apperrors.New(
			apperrors.ErrValidation, "invalid_display_name", "display name is too long",
		)
	}

	secretHash, err := authpkg.HashPassword(password, s.cfg.BcryptCost)
	if err != nil {
		return Session{}, apperrors.From(err, "hash_failed", "failed to create account")
	}

	var user model.User
	err = s.repo.WithTx(ctx, func(tx repository.Repos) error {
		created, createErr := tx.Users.CreateUser(ctx, email, displayName)
		if errors.Is(createErr, apperrors.ErrConflict) {
			return emailTaken()
		}
		if createErr != nil {
			return createErr
		}
		if identityErr := tx.Users.CreatePasswordIdentity(
			ctx, created.ID, email, secretHash,
		); identityErr != nil {
			if errors.Is(identityErr, apperrors.ErrConflict) {
				return emailTaken()
			}
			return identityErr
		}
		user = created
		return nil
	})
	if err != nil {
		if errors.Is(err, apperrors.ErrConflict) {
			return Session{}, emailTaken()
		}
		return Session{}, apperrors.From(err, "create_user_failed", "failed to create account")
	}

	return s.issueSession(ctx, user)
}

func (s *Service) Login(ctx context.Context, email, password string) (Session, error) {
	email = authpkg.NormalizeEmail(email)
	credential, err := s.repo.Repos().Users.GetPasswordCredential(ctx, email)
	if errors.Is(err, apperrors.ErrNotFound) {
		return Session{}, invalidCredentials()
	}
	if err != nil {
		return Session{}, apperrors.From(err, "login_failed", "failed to sign in")
	}
	if err := authpkg.VerifyPassword(credential.SecretHash, password); err != nil {
		return Session{}, invalidCredentials()
	}
	return s.issueSession(ctx, credential.User)
}

// Refresh exchanges a valid refresh token for a new access token. The refresh
// token itself stays stable and its expiry slides forward on every use, so an
// active client is not signed out by the short access-token lifetime.
func (s *Service) Refresh(ctx context.Context, refreshToken string) (Session, error) {
	refreshToken = strings.TrimSpace(refreshToken)
	if refreshToken == "" {
		return Session{}, invalidRefreshToken()
	}

	accessToken, accessTokenHash, err := authpkg.NewSessionToken()
	if err != nil {
		return Session{}, apperrors.From(err, "session_failed", "failed to refresh session")
	}

	now := time.Now().UTC()
	accessExpiresAt := now.Add(s.cfg.AccessTTL)
	refreshExpiresAt := now.Add(s.cfg.RefreshTTL)

	user, err := s.repo.Repos().Sessions.RotateAccessToken(
		ctx,
		authpkg.HashToken(refreshToken),
		accessTokenHash,
		refreshExpiresAt,
		accessExpiresAt,
	)
	if errors.Is(err, apperrors.ErrNotFound) {
		return Session{}, invalidRefreshToken()
	}
	if err != nil {
		return Session{}, apperrors.From(err, "refresh_failed", "failed to refresh session")
	}

	return Session{
		AccessToken:      accessToken,
		AccessExpiresAt:  accessExpiresAt,
		RefreshToken:     refreshToken,
		RefreshExpiresAt: refreshExpiresAt,
		User:             user,
	}, nil
}

// LogoutByAccessToken removes the session that owns the given access token.
// It is idempotent so signing out twice still returns success.
func (s *Service) LogoutByAccessToken(ctx context.Context, accessToken string) error {
	accessToken = strings.TrimSpace(accessToken)
	if accessToken == "" {
		return nil
	}
	if err := s.repo.Repos().Sessions.DeleteSessionByAccessToken(
		ctx, authpkg.HashToken(accessToken),
	); err != nil {
		return apperrors.From(err, "logout_failed", "failed to sign out")
	}
	return nil
}

// LogoutByRefreshToken removes the session without requiring a still-valid
// access token, which matters when the browser has been idle for over an hour.
func (s *Service) LogoutByRefreshToken(ctx context.Context, refreshToken string) error {
	refreshToken = strings.TrimSpace(refreshToken)
	if refreshToken == "" {
		return nil
	}
	if err := s.repo.Repos().Sessions.DeleteSessionByRefreshToken(
		ctx, authpkg.HashToken(refreshToken),
	); err != nil {
		return apperrors.From(err, "logout_failed", "failed to sign out")
	}
	return nil
}

// Authenticate resolves an opaque access token to a user and its storage hash.
func (s *Service) Authenticate(ctx context.Context, token string) (model.User, string, error) {
	if strings.TrimSpace(token) == "" {
		return model.User{}, "", apperrors.New(
			apperrors.ErrUnauthorized, "unauthorized", "authentication required",
		)
	}
	tokenHash := authpkg.HashToken(token)
	user, err := s.repo.Repos().Sessions.GetSessionUserByAccessToken(ctx, tokenHash)
	if errors.Is(err, apperrors.ErrNotFound) {
		return model.User{}, "", apperrors.New(
			apperrors.ErrUnauthorized, "unauthorized", "access token is invalid or expired",
		)
	}
	if err != nil {
		return model.User{}, "", apperrors.From(err, "auth_failed", "failed to authenticate")
	}
	_ = s.repo.Repos().Sessions.TouchSession(ctx, tokenHash)
	return user, tokenHash, nil
}

func (s *Service) Providers() []string {
	return s.cfg.OAuth.Names()
}

func (s *Service) StartOAuth(name string) (authURL, state string, err error) {
	provider, ok := s.cfg.OAuth.Get(name)
	if !ok {
		return "", "", unknownProvider()
	}
	state, err = authpkg.NewOAuthState()
	if err != nil {
		return "", "", apperrors.From(err, "oauth_state_failed", "failed to start oauth flow")
	}
	return provider.OAuth.AuthCodeURL(state), state, nil
}

func (s *Service) CompleteOAuth(
	ctx context.Context,
	providerName, cookieState, queryState, code string,
) (Session, error) {
	provider, ok := s.cfg.OAuth.Get(providerName)
	if !ok {
		return Session{}, unknownProvider()
	}
	if err := authpkg.ValidOAuthState(cookieState, queryState); err != nil {
		return Session{}, apperrors.New(
			apperrors.ErrValidation, "invalid_state", "oauth state is invalid or expired",
		)
	}

	token, err := provider.OAuth.Exchange(ctx, code)
	if err != nil {
		return Session{}, apperrors.New(
			apperrors.ErrValidation, "exchange_failed", "failed to exchange oauth code",
		)
	}
	profile, err := provider.Profile(ctx, provider.OAuth.Client(ctx, token))
	if err != nil {
		return Session{}, apperrors.New(
			apperrors.ErrValidation, "profile_failed", "failed to load oauth profile",
		)
	}

	profile.Email = authpkg.NormalizeEmail(profile.Email)
	if err := authpkg.ValidateEmail(profile.Email); err != nil {
		return Session{}, apperrors.New(
			apperrors.ErrValidation, "email_missing", "oauth provider did not return a usable email",
		)
	}
	profile.Subject = strings.TrimSpace(profile.Subject)
	if profile.Subject == "" {
		return Session{}, apperrors.New(
			apperrors.ErrValidation, "profile_failed", "oauth provider returned an empty subject",
		)
	}
	displayName := strings.TrimSpace(profile.DisplayName)
	if displayName == "" {
		displayName = defaultDisplayName(profile.Email)
	}

	user, err := s.resolveOAuthUser(ctx, provider.Name, profile.Subject, profile.Email, displayName)
	if errors.Is(err, apperrors.ErrConflict) {
		return Session{}, apperrors.New(
			apperrors.ErrConflict, "identity_conflict", "this identity is already linked",
		)
	}
	if err != nil {
		return Session{}, apperrors.From(err, "account_failed", "failed to create or link account")
	}

	session, err := s.issueSession(ctx, user)
	if err != nil {
		return Session{}, err
	}
	return session, nil
}

// CleanupSessions periodically removes expired server sessions until ctx ends.
func (s *Service) CleanupSessions(ctx context.Context) {
	ticker := time.NewTicker(sessionCleanupInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			cleanupCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			if err := s.repo.Repos().Sessions.DeleteExpiredSessions(cleanupCtx); err != nil {
				slog.Warn("session cleanup failed", "error", err)
			}
			cancel()
		}
	}
}

func (s *Service) resolveOAuthUser(
	ctx context.Context,
	provider, subject, email, displayName string,
) (model.User, error) {
	user, err := s.repo.Repos().Users.GetUserByProviderSubject(ctx, provider, subject)
	if err == nil {
		return user, nil
	}
	if !errors.Is(err, apperrors.ErrNotFound) {
		return model.User{}, err
	}

	for attempt := 0; attempt < 2; attempt++ {
		var resolved model.User
		err = s.repo.WithTx(ctx, func(tx repository.Repos) error {
			existing, lookupErr := tx.Users.GetUserByProviderSubject(ctx, provider, subject)
			if lookupErr == nil {
				resolved = existing
				return nil
			}
			if !errors.Is(lookupErr, apperrors.ErrNotFound) {
				return lookupErr
			}

			user, userErr := tx.Users.GetUserByEmail(ctx, email)
			if errors.Is(userErr, apperrors.ErrNotFound) {
				user, userErr = tx.Users.CreateUser(ctx, email, displayName)
				if errors.Is(userErr, apperrors.ErrConflict) {
					return userErr
				}
				if userErr != nil {
					return userErr
				}
			} else if userErr != nil {
				return userErr
			}

			if identityErr := tx.Users.CreateIdentity(
				ctx, user.ID, provider, subject, email,
			); identityErr != nil {
				return identityErr
			}
			resolved = user
			return nil
		})
		if err == nil {
			return resolved, nil
		}
		if errors.Is(err, apperrors.ErrConflict) && attempt == 0 {
			if user, lookupErr := s.repo.Repos().Users.GetUserByProviderSubject(
				ctx, provider, subject,
			); lookupErr == nil {
				return user, nil
			}
			continue
		}
		return model.User{}, err
	}
	return model.User{}, apperrors.ErrConflict
}

func (s *Service) issueSession(ctx context.Context, user model.User) (Session, error) {
	accessToken, accessTokenHash, err := authpkg.NewSessionToken()
	if err != nil {
		return Session{}, apperrors.From(err, "session_failed", "failed to create session")
	}
	refreshToken, refreshTokenHash, err := authpkg.NewSessionToken()
	if err != nil {
		return Session{}, apperrors.From(err, "session_failed", "failed to create session")
	}

	now := time.Now().UTC()
	accessExpiresAt := now.Add(s.cfg.AccessTTL)
	refreshExpiresAt := now.Add(s.cfg.RefreshTTL)

	if err := s.repo.Repos().Sessions.CreateSession(
		ctx,
		refreshTokenHash,
		accessTokenHash,
		user.ID,
		refreshExpiresAt,
		accessExpiresAt,
	); err != nil {
		return Session{}, apperrors.From(err, "session_failed", "failed to create session")
	}

	return Session{
		AccessToken:      accessToken,
		AccessExpiresAt:  accessExpiresAt,
		RefreshToken:     refreshToken,
		RefreshExpiresAt: refreshExpiresAt,
		User:             user,
	}, nil
}

func emailTaken() error {
	return apperrors.New(apperrors.ErrConflict, "email_taken", "email is already registered")
}

func invalidCredentials() error {
	return apperrors.New(
		apperrors.ErrUnauthorized, "invalid_credentials", "invalid email or password",
	)
}

func invalidRefreshToken() error {
	return apperrors.New(
		apperrors.ErrUnauthorized, "invalid_refresh_token", "refresh token is invalid or expired",
	)
}

func unknownProvider() error {
	return apperrors.New(
		apperrors.ErrNotFound, "unknown_provider", "oauth provider is not configured",
	)
}

func defaultDisplayName(email string) string {
	if at := strings.IndexByte(email, '@'); at > 0 {
		return email[:at]
	}
	return email
}
