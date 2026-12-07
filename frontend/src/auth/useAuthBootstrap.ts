import { useEffect } from "react";

import { useUiStore } from "../app/uiStore";
import { useAuthStore } from "./store";

/**
 * Restores a persisted session once and consumes the OAuth redirect fragment
 * produced by the backend callback
 * (#oauth_refresh_token=... / #oauth_error=...).
 */
export function useAuthBootstrap() {
  useEffect(() => {
    const hash = window.location.hash;
    if (hash) {
      const params = new URLSearchParams(hash.replace(/^#/, ""));
      // `oauth_token` is accepted for older backends that used one token.
      const refreshToken =
        params.get("oauth_refresh_token") ?? params.get("oauth_token");
      const oauthError = params.get("oauth_error");
      if (refreshToken || oauthError) {
        window.history.replaceState(
          null,
          "",
          window.location.pathname + window.location.search,
        );
        if (refreshToken) {
          void useAuthStore
            .getState()
            .acceptRefreshToken(refreshToken)
            .then((ok) => {
              if (ok) useUiStore.getState().showNotice("Вход через OAuth выполнен");
            });
          return;
        }
        useAuthStore.setState({ error: oauthError });
      }
    }
    void useAuthStore.getState().restore();
  }, []);
}
