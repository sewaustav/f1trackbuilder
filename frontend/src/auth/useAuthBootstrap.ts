/*
 * Copyright (C) 2026 Vsevolod Ustav
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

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
