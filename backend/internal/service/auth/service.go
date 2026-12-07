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
	SessionTTL        time.Duration
	BcryptCost        int
	AllowRegistration bool
	OAuth             *authpkg.OAuthRegistry
}

type Service struct {
	repo repository.Store
	cfg  Config
}

func New(repo repository.Store, cfg Config) *Service {
	if cfg.SessionTTL <= 0 {
		cfg.SessionTTL = 30 * 24 * time.Hour
	}
	if cfg.OAuth == nil {
		cfg.OAuth = authpkg.NewOAuthRegistry(nil)
	}
	return &Service{repo: repo, cfg: cfg}
}

type Session struct {
	Token     string     `json:"token"`
	ExpiresAt time.Time  `json:"expiresAt"`
	User      model.User `json:"user"`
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

func (s *Service) Logout(ctx context.Context, tokenHash string) error {
	if err := s.repo.Repos().Sessions.DeleteSession(ctx, tokenHash); err != nil {
		return apperrors.From(err, "logout_failed", "failed to sign out")
	}
	return nil
}

// Authenticate resolves an opaque bearer token to a user and its storage hash.
func (s *Service) Authenticate(ctx context.Context, token string) (model.User, string, error) {
	if strings.TrimSpace(token) == "" {
		return model.User{}, "", apperrors.New(
			apperrors.ErrUnauthorized, "unauthorized", "authentication required",
		)
	}
	tokenHash := authpkg.HashToken(token)
	user, err := s.repo.Repos().Sessions.GetSessionUser(ctx, tokenHash)
	if errors.Is(err, apperrors.ErrNotFound) {
		return model.User{}, "", apperrors.New(
			apperrors.ErrUnauthorized, "unauthorized", "session is invalid or expired",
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
	token, tokenHash, err := authpkg.NewSessionToken()
	if err != nil {
		return Session{}, apperrors.From(err, "session_failed", "failed to create session")
	}
	expiresAt := time.Now().Add(s.cfg.SessionTTL)
	if err := s.repo.Repos().Sessions.CreateSession(
		ctx, tokenHash, user.ID, expiresAt,
	); err != nil {
		return Session{}, apperrors.From(err, "session_failed", "failed to create session")
	}
	return Session{Token: token, ExpiresAt: expiresAt, User: user}, nil
}

func emailTaken() error {
	return apperrors.New(apperrors.ErrConflict, "email_taken", "email is already registered")
}

func invalidCredentials() error {
	return apperrors.New(
		apperrors.ErrUnauthorized, "invalid_credentials", "invalid email or password",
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
