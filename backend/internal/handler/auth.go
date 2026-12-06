package handler

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"github.com/sewaustav/f1trackbuilder/backend/internal/auth"
	"github.com/sewaustav/f1trackbuilder/backend/internal/store"
)

const (
	ctxUserKey      = "f1tb.user"
	ctxTokenHashKey = "f1tb.tokenHash"
)

type registerRequest struct {
	Email       string `json:"email"`
	Password    string `json:"password"`
	DisplayName string `json:"displayName"`
}

type loginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type sessionResponse struct {
	Token     string     `json:"token"`
	ExpiresAt time.Time  `json:"expiresAt"`
	User      store.User `json:"user"`
}

func (h *Handler) register(c *gin.Context) {
	if !h.allowRegistration {
		apiError(c, http.StatusForbidden, "registration_disabled", "registration is disabled")
		return
	}

	var req registerRequest
	if !bindJSON(c, &req) {
		return
	}

	email := auth.NormalizeEmail(req.Email)
	if err := auth.ValidateEmail(email); err != nil {
		apiError(c, http.StatusBadRequest, "invalid_email", err.Error())
		return
	}
	if err := auth.ValidatePassword(req.Password); err != nil {
		apiError(c, http.StatusBadRequest, "weak_password", err.Error())
		return
	}

	displayName := strings.TrimSpace(req.DisplayName)
	if displayName == "" {
		displayName = defaultDisplayName(email)
	}
	if len(displayName) > 80 {
		apiError(c, http.StatusBadRequest, "invalid_display_name", "display name is too long")
		return
	}

	secretHash, err := auth.HashPassword(req.Password, h.bcryptCost)
	if err != nil {
		apiError(c, http.StatusInternalServerError, "hash_failed", "failed to create account")
		return
	}

	user, err := h.store.CreateUserWithPassword(c.Request.Context(), email, displayName, secretHash)
	if errors.Is(err, store.ErrConflict) {
		apiError(c, http.StatusConflict, "email_taken", "email is already registered")
		return
	}
	if err != nil {
		apiError(c, http.StatusInternalServerError, "create_user_failed", "failed to create account")
		return
	}

	h.issueSession(c, http.StatusCreated, user)
}

func (h *Handler) login(c *gin.Context) {
	var req loginRequest
	if !bindJSON(c, &req) {
		return
	}

	email := auth.NormalizeEmail(req.Email)
	credential, err := h.store.GetPasswordCredential(c.Request.Context(), email)
	if errors.Is(err, store.ErrNotFound) {
		apiError(c, http.StatusUnauthorized, "invalid_credentials", "invalid email or password")
		return
	}
	if err != nil {
		apiError(c, http.StatusInternalServerError, "login_failed", "failed to sign in")
		return
	}
	if err := auth.VerifyPassword(credential.SecretHash, req.Password); err != nil {
		apiError(c, http.StatusUnauthorized, "invalid_credentials", "invalid email or password")
		return
	}

	h.issueSession(c, http.StatusOK, credential.User)
}

func (h *Handler) logout(c *gin.Context) {
	tokenHash := c.GetString(ctxTokenHashKey)
	if err := h.store.DeleteSession(c.Request.Context(), tokenHash); err != nil {
		apiError(c, http.StatusInternalServerError, "logout_failed", "failed to sign out")
		return
	}
	c.Status(http.StatusNoContent)
}

func (h *Handler) me(c *gin.Context) {
	user, ok := currentUser(c)
	if !ok {
		apiError(c, http.StatusUnauthorized, "unauthorized", "authentication required")
		return
	}
	c.JSON(http.StatusOK, gin.H{"user": user})
}

func (h *Handler) issueSession(c *gin.Context, status int, user store.User) {
	session, err := h.createSession(c.Request.Context(), user)
	if err != nil {
		apiError(c, http.StatusInternalServerError, "session_failed", "failed to create session")
		return
	}
	c.JSON(status, session)
}

func (h *Handler) createSession(ctx context.Context, user store.User) (sessionResponse, error) {
	token, tokenHash, err := auth.NewSessionToken()
	if err != nil {
		return sessionResponse{}, err
	}
	expiresAt := time.Now().Add(h.sessionTTL)
	if err := h.store.CreateSession(ctx, tokenHash, user.ID, expiresAt); err != nil {
		return sessionResponse{}, err
	}
	return sessionResponse{Token: token, ExpiresAt: expiresAt, User: user}, nil
}

// requireAuth resolves a bearer token and stores the user in the gin context.
func (h *Handler) requireAuth(c *gin.Context) {
	token, ok := bearerToken(c)
	if !ok {
		apiError(c, http.StatusUnauthorized, "unauthorized", "authentication required")
		c.Abort()
		return
	}
	tokenHash := auth.HashToken(token)
	user, err := h.store.GetSessionUser(c.Request.Context(), tokenHash)
	if errors.Is(err, store.ErrNotFound) {
		apiError(c, http.StatusUnauthorized, "unauthorized", "session is invalid or expired")
		c.Abort()
		return
	}
	if err != nil {
		apiError(c, http.StatusInternalServerError, "auth_failed", "failed to authenticate")
		c.Abort()
		return
	}
	_ = h.store.TouchSession(c.Request.Context(), tokenHash)
	c.Set(ctxUserKey, user)
	c.Set(ctxTokenHashKey, tokenHash)
	c.Next()
}

func currentUser(c *gin.Context) (store.User, bool) {
	value, exists := c.Get(ctxUserKey)
	if !exists {
		return store.User{}, false
	}
	user, ok := value.(store.User)
	return user, ok
}

func bearerToken(c *gin.Context) (string, bool) {
	header := strings.TrimSpace(c.GetHeader("Authorization"))
	if len(header) < len("Bearer ") {
		return "", false
	}
	if !strings.EqualFold(header[:len("Bearer ")], "Bearer ") {
		return "", false
	}
	token := strings.TrimSpace(header[len("Bearer "):])
	return token, token != ""
}

func defaultDisplayName(email string) string {
	if at := strings.IndexByte(email, '@'); at > 0 {
		return email[:at]
	}
	return email
}
