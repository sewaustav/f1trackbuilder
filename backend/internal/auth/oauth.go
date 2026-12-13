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
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"golang.org/x/oauth2"
)

// OAuthProfile is the provider-independent identity data the application needs.
// Each provider adapter maps its own user-info payload into this shape.
type OAuthProfile struct {
	Subject     string
	Email       string
	DisplayName string
}

// OAuthProvider couples OAuth2 client configuration with the provider-specific
// user-info request. Adding a new provider means adding a constructor and
// registering it in config.Load; no handler or store changes are required.
type OAuthProvider struct {
	Name    string
	OAuth   *oauth2.Config
	Profile func(ctx context.Context, client *http.Client) (OAuthProfile, error)
}

// OAuthRegistry exposes only configured providers. Providers without client
// credentials are simply absent, so the frontend can render what is available.
type OAuthRegistry struct {
	providers map[string]OAuthProvider
	order     []string
}

func NewOAuthRegistry(providers []OAuthProvider) *OAuthRegistry {
	registry := &OAuthRegistry{providers: make(map[string]OAuthProvider, len(providers))}
	for _, provider := range providers {
		if provider.OAuth == nil || provider.Profile == nil {
			continue
		}
		name := strings.ToLower(strings.TrimSpace(provider.Name))
		if name == "" {
			continue
		}
		provider.Name = name
		registry.providers[name] = provider
		registry.order = append(registry.order, name)
	}
	return registry
}

func (r *OAuthRegistry) Get(name string) (OAuthProvider, bool) {
	if r == nil {
		return OAuthProvider{}, false
	}
	provider, ok := r.providers[strings.ToLower(name)]
	return provider, ok
}

func (r *OAuthRegistry) Names() []string {
	if r == nil || len(r.order) == 0 {
		return []string{}
	}
	out := make([]string, len(r.order))
	copy(out, r.order)
	return out
}

// GoogleProvider returns the standard Google OIDC configuration. Google's
// user-info endpoint accepts the access token and returns `sub`, `email` and
// `name`.
func GoogleProvider(clientID, clientSecret, redirectURL string) OAuthProvider {
	provider := OAuthProvider{
		Name: "google",
		OAuth: &oauth2.Config{
			ClientID:     clientID,
			ClientSecret: clientSecret,
			RedirectURL:  redirectURL,
			Scopes:       []string{"openid", "email", "profile"},
			Endpoint: oauth2.Endpoint{
				AuthURL:  "https://accounts.google.com/o/oauth2/v2/auth",
				TokenURL: "https://oauth2.googleapis.com/token",
			},
		},
	}
	provider.Profile = func(ctx context.Context, client *http.Client) (OAuthProfile, error) {
		var payload struct {
			Subject string `json:"sub"`
			Email   string `json:"email"`
			Name    string `json:"name"`
		}
		if err := getJSON(ctx, client, "https://openidconnect.googleapis.com/v1/userinfo", &payload); err != nil {
			return OAuthProfile{}, err
		}
		return OAuthProfile{
			Subject:     payload.Subject,
			Email:       payload.Email,
			DisplayName: payload.Name,
		}, nil
	}
	return provider
}

// GitHubProvider uses GitHub's OAuth2 endpoints. The profile endpoint may omit
// a public email; in that case the user must expose one or link the account to
// an existing email-based user manually.
func GitHubProvider(clientID, clientSecret, redirectURL string) OAuthProvider {
	provider := OAuthProvider{
		Name: "github",
		OAuth: &oauth2.Config{
			ClientID:     clientID,
			ClientSecret: clientSecret,
			RedirectURL:  redirectURL,
			Scopes:       []string{"read:user", "user:email"},
			Endpoint: oauth2.Endpoint{
				AuthURL:  "https://github.com/login/oauth/authorize",
				TokenURL: "https://github.com/login/oauth/access_token",
			},
		},
	}
	provider.Profile = func(ctx context.Context, client *http.Client) (OAuthProfile, error) {
		var payload struct {
			ID    int64  `json:"id"`
			Login string `json:"login"`
			Name  string `json:"name"`
			Email string `json:"email"`
		}
		if err := getJSON(ctx, client, "https://api.github.com/user", &payload); err != nil {
			return OAuthProfile{}, err
		}
		profile := OAuthProfile{
			Subject:     fmt.Sprintf("%d", payload.ID),
			Email:       strings.TrimSpace(payload.Email),
			DisplayName: strings.TrimSpace(payload.Name),
		}
		if profile.DisplayName == "" {
			profile.DisplayName = payload.Login
		}
		if profile.Email == "" {
			email, err := primaryGitHubEmail(ctx, client)
			if err == nil {
				profile.Email = email
			}
		}
		return profile, nil
	}
	return provider
}

func primaryGitHubEmail(ctx context.Context, client *http.Client) (string, error) {
	var emails []struct {
		Email   string `json:"email"`
		Primary bool   `json:"primary"`
	}
	if err := getJSON(ctx, client, "https://api.github.com/user/emails", &emails); err != nil {
		return "", err
	}
	for _, item := range emails {
		if item.Primary {
			return strings.TrimSpace(item.Email), nil
		}
	}
	if len(emails) > 0 {
		return strings.TrimSpace(emails[0].Email), nil
	}
	return "", errors.New("github account has no email")
}

func getJSON(ctx context.Context, client *http.Client, url string, dst any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(res.Body, 512))
		return fmt.Errorf("oauth userinfo: status %d: %s", res.StatusCode, strings.TrimSpace(string(body)))
	}
	decoder := json.NewDecoder(io.LimitReader(res.Body, 1<<20))
	return decoder.Decode(dst)
}
