package handler

import (
	"errors"
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/sewaustav/f1trackbuilder/backend/internal/auth"
	"github.com/sewaustav/f1trackbuilder/backend/internal/store"
)

// oauthProviders lets the SPA render only the login buttons that are actually
// configured on this deployment.
func (h *Handler) oauthProviders(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"providers": h.oauth.Names()})
}

// oauthStart begins the authorization-code flow. The CSRF state lives in an
// HttpOnly cookie, so no server-side session store is needed.
func (h *Handler) oauthStart(c *gin.Context) {
	provider, ok := h.oauth.Get(c.Param("provider"))
	if !ok {
		apiError(c, http.StatusNotFound, "unknown_provider", "oauth provider is not configured")
		return
	}

	state, err := auth.NewOAuthState()
	if err != nil {
		apiError(c, http.StatusInternalServerError, "oauth_state_failed", "failed to start oauth flow")
		return
	}

	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(
		auth.OAuthStateCookie,
		state,
		int(auth.OAuthStateTTL.Seconds()),
		"/api/v1/auth/oauth",
		"",
		h.secureCookies,
		true,
	)

	c.Redirect(http.StatusFound, provider.OAuth.AuthCodeURL(state))
}

// oauthCallback exchanges the authorization code, resolves the external
// identity to a local user and issues the same opaque session token as
// password login. Browsers are redirected to the SPA with the token in the URL
// fragment; API clients can request JSON with ?redirect=0.
func (h *Handler) oauthCallback(c *gin.Context) {
	provider, ok := h.oauth.Get(c.Param("provider"))
	if !ok {
		apiError(c, http.StatusNotFound, "unknown_provider", "oauth provider is not configured")
		return
	}

	stateCookie, err := c.Cookie(auth.OAuthStateCookie)
	if err == nil {
		c.SetSameSite(http.SameSiteLaxMode)
		c.SetCookie(auth.OAuthStateCookie, "", -1, "/api/v1/auth/oauth", "", h.secureCookies, true)
	}
	if err := auth.ValidOAuthState(stateCookie, c.Query("state")); err != nil {
		h.oauthFailure(c, "invalid_state", "oauth state is invalid or expired")
		return
	}

	token, err := provider.OAuth.Exchange(c.Request.Context(), c.Query("code"))
	if err != nil {
		h.oauthFailure(c, "exchange_failed", "failed to exchange oauth code")
		return
	}

	profile, err := provider.Profile(c.Request.Context(), provider.OAuth.Client(c.Request.Context(), token))
	if err != nil {
		h.oauthFailure(c, "profile_failed", "failed to load oauth profile")
		return
	}
	profile.Email = auth.NormalizeEmail(profile.Email)
	if err := auth.ValidateEmail(profile.Email); err != nil {
		h.oauthFailure(c, "email_missing", "oauth provider did not return a usable email")
		return
	}
	profile.Subject = strings.TrimSpace(profile.Subject)
	if profile.Subject == "" {
		h.oauthFailure(c, "profile_failed", "oauth provider returned an empty subject")
		return
	}
	displayName := strings.TrimSpace(profile.DisplayName)
	if displayName == "" {
		displayName = defaultDisplayName(profile.Email)
	}

	user, err := h.store.GetOrCreateOAuthUser(
		c.Request.Context(), provider.Name, profile.Subject, profile.Email, displayName,
	)
	if errors.Is(err, store.ErrConflict) {
		h.oauthFailure(c, "identity_conflict", "this identity is already linked")
		return
	}
	if err != nil {
		h.oauthFailure(c, "account_failed", "failed to create or link account")
		return
	}

	session, err := h.createSession(c.Request.Context(), user)
	if err != nil {
		h.oauthFailure(c, "session_failed", "failed to create session")
		return
	}

	if c.Query("redirect") == "0" {
		c.JSON(http.StatusOK, session)
		return
	}

	target := strings.TrimRight(h.frontendURL, "/") + "/#oauth_token=" + url.QueryEscape(session.Token)
	c.Redirect(http.StatusFound, target)
}

func (h *Handler) oauthFailure(c *gin.Context, code, message string) {
	if c.Query("redirect") == "0" {
		apiError(c, http.StatusBadRequest, code, message)
		return
	}
	target := strings.TrimRight(h.frontendURL, "/") + "/#oauth_error=" + url.QueryEscape(code)
	c.Redirect(http.StatusFound, target)
}
