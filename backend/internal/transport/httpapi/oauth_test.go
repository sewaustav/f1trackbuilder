package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"golang.org/x/oauth2"

	"github.com/sewaustav/f1trackbuilder/backend/internal/auth"
	"github.com/sewaustav/f1trackbuilder/backend/internal/repository/memory"
	authsvc "github.com/sewaustav/f1trackbuilder/backend/internal/service/auth"
	projectsvc "github.com/sewaustav/f1trackbuilder/backend/internal/service/project"
)

func oauthTestHandler() *Handler {
	store := memory.New()
	provider := auth.OAuthProvider{
		Name: "test",
		OAuth: &oauth2.Config{
			ClientID:    "client",
			RedirectURL: "http://localhost/api/v1/auth/oauth/test/callback",
			Endpoint: oauth2.Endpoint{
				AuthURL:  "https://example.com/authorize",
				TokenURL: "https://example.com/token",
			},
		},
		Profile: func(context.Context, *http.Client) (auth.OAuthProfile, error) {
			return auth.OAuthProfile{Subject: "1", Email: "oauth@example.com"}, nil
		},
	}
	authService := authsvc.New(store, authsvc.Config{
		AccessTTL:         time.Hour,
		RefreshTTL:        time.Hour,
		BcryptCost:        4,
		AllowRegistration: true,
		OAuth:             auth.NewOAuthRegistry([]auth.OAuthProvider{provider}),
	})
	return New(authService, projectsvc.New(store), testElevation{}, Options{
		FrontendURL: "http://localhost:5173",
		HealthCheck: store.Ping,
	})
}

func TestOAuthProvidersEndpoint(t *testing.T) {
	h := oauthTestHandler()
	rec := performRequest(h, http.MethodGet, "/api/v1/auth/oauth/providers", "", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	var payload struct {
		Providers []string `json:"providers"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if len(payload.Providers) != 1 || payload.Providers[0] != "test" {
		t.Fatalf("providers = %v", payload.Providers)
	}
}

func TestOAuthStartRedirectsAndSetsState(t *testing.T) {
	h := oauthTestHandler()
	rec := performRequest(h, http.MethodGet, "/api/v1/auth/oauth/test/start", "", "")
	if rec.Code != http.StatusFound {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	location := rec.Header().Get("Location")
	if location == "" || location[:len("https://example.com/authorize")] != "https://example.com/authorize" {
		t.Fatalf("location = %q", location)
	}
	cookies := rec.Result().Cookies()
	found := false
	for _, cookie := range cookies {
		if cookie.Name == auth.OAuthStateCookie && cookie.Value != "" {
			found = true
		}
	}
	if !found {
		t.Fatal("oauth state cookie was not set")
	}
}

func TestOAuthUnknownProvider(t *testing.T) {
	h := oauthTestHandler()
	for _, path := range []string{
		"/api/v1/auth/oauth/nope/start",
		"/api/v1/auth/oauth/nope/callback?state=x&code=y",
	} {
		rec := performRequest(h, http.MethodGet, path, "", "")
		if rec.Code != http.StatusNotFound {
			t.Fatalf("%s status = %d, want 404", path, rec.Code)
		}
	}
}

func TestOAuthCallbackRejectsMissingState(t *testing.T) {
	h := oauthTestHandler()
	rec := performRequest(h, http.MethodGet,
		"/api/v1/auth/oauth/test/callback?redirect=0&state=abc&code=def", "", "")
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400: %s", rec.Code, rec.Body.String())
	}
}
