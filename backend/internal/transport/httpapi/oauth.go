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

package httpapi

import (
	"errors"
	"net/http"
	"net/url"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/sewaustav/f1trackbuilder/backend/internal/apperrors"
	authpkg "github.com/sewaustav/f1trackbuilder/backend/internal/auth"
)

func (h *Handler) oauthProviders(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"providers": h.auth.Providers()})
}

func (h *Handler) oauthStart(c *gin.Context) {
	authURL, state, err := h.auth.StartOAuth(c.Param("provider"))
	if err != nil {
		writeError(c, err)
		return
	}

	c.SetSameSite(http.SameSiteLaxMode)
	c.SetCookie(
		authpkg.OAuthStateCookie,
		state,
		int(authpkg.OAuthStateTTL.Seconds()),
		"/api/v1/auth/oauth",
		"",
		h.secure,
		true,
	)
	c.Redirect(http.StatusFound, authURL)
}

func (h *Handler) oauthCallback(c *gin.Context) {
	stateCookie, err := c.Cookie(authpkg.OAuthStateCookie)
	if err == nil {
		c.SetSameSite(http.SameSiteLaxMode)
		c.SetCookie(authpkg.OAuthStateCookie, "", -1, "/api/v1/auth/oauth", "", h.secure, true)
	}

	session, err := h.auth.CompleteOAuth(
		c.Request.Context(),
		c.Param("provider"),
		stateCookie,
		c.Query("state"),
		c.Query("code"),
	)
	if err != nil {
		// An unknown provider is a plain 404 even in browser mode.
		if errors.Is(err, apperrors.ErrNotFound) {
			writeError(c, err)
			return
		}
		h.oauthFailure(c, err)
		return
	}

	if c.Query("redirect") == "0" {
		c.JSON(http.StatusOK, session)
		return
	}
	target := strings.TrimRight(h.frontend, "/") + "/#oauth_refresh_token=" + url.QueryEscape(session.RefreshToken)
	c.Redirect(http.StatusFound, target)
}

func (h *Handler) oauthFailure(c *gin.Context, err error) {
	code := "oauth_failed"
	message := "oauth sign in failed"
	var appErr *apperrors.Error
	if errors.As(err, &appErr) {
		if appErr.Code != "" {
			code = appErr.Code
		}
		if appErr.Message != "" {
			message = appErr.Message
		}
	}
	if c.Query("redirect") == "0" {
		apiError(c, http.StatusBadRequest, code, message)
		return
	}
	target := strings.TrimRight(h.frontend, "/") + "/#oauth_error=" + url.QueryEscape(code)
	c.Redirect(http.StatusFound, target)
}
