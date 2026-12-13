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

import { create } from "zustand";

import {
  getRefreshToken,
  login as apiLogin,
  logout as apiLogout,
  refreshSession,
  register as apiRegister,
  setAuthTokens,
  setSessionListener,
  type Session,
  type User,
} from "../api/client";

const REFRESH_TOKEN_KEY = "f1tb.auth.refreshToken";
const LEGACY_TOKEN_KEY = "f1tb.auth.token";

export type AuthStatus = "idle" | "loading" | "authenticated" | "anonymous";

function readRefreshToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const current = window.localStorage.getItem(REFRESH_TOKEN_KEY);
    if (current) return current;
    // Tokens issued before the access/refresh split are still valid refresh
    // credentials after migration 003.
    const legacy = window.localStorage.getItem(LEGACY_TOKEN_KEY);
    if (legacy) {
      window.localStorage.setItem(REFRESH_TOKEN_KEY, legacy);
      window.localStorage.removeItem(LEGACY_TOKEN_KEY);
      return legacy;
    }
    return null;
  } catch {
    return null;
  }
}

function writeRefreshToken(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token) window.localStorage.setItem(REFRESH_TOKEN_KEY, token);
    else window.localStorage.removeItem(REFRESH_TOKEN_KEY);
    window.localStorage.removeItem(LEGACY_TOKEN_KEY);
  } catch {
    // Private mode / quota: the in-memory session still works.
  }
}

const initialRefreshToken = readRefreshToken();
setAuthTokens({ accessToken: null, refreshToken: initialRefreshToken });

interface AuthStore {
  user: User | null;
  status: AuthStatus;
  error: string | null;
  restore: () => Promise<void>;
  login: (email: string, password: string) => Promise<boolean>;
  register: (
    email: string,
    password: string,
    displayName?: string,
  ) => Promise<boolean>;
  acceptRefreshToken: (refreshToken: string) => Promise<boolean>;
  logout: () => Promise<void>;
  clearError: () => void;
}

export const useAuthStore = create<AuthStore>((set) => {
  const applySession = (session: Session) => {
    setAuthTokens({
      accessToken: session.accessToken,
      refreshToken: session.refreshToken,
    });
    writeRefreshToken(session.refreshToken);
    set({ user: session.user, status: "authenticated", error: null });
  };

  const clearSession = () => {
    setAuthTokens(null);
    writeRefreshToken(null);
    set({ user: null, status: "anonymous" });
  };

  return {
    user: null,
    status: "idle",
    error: null,

    clearError: () => set({ error: null }),

    restore: async () => {
      const refresh = getRefreshToken() ?? readRefreshToken();
      if (!refresh) {
        set({ status: "anonymous" });
        return;
      }
      setAuthTokens({ accessToken: null, refreshToken: refresh });
      set({ status: "loading" });
      try {
        const session = await refreshSession();
        applySession(session);
      } catch (error) {
        const status =
          error instanceof Error && "status" in error
            ? (error as { status: number }).status
            : 0;
        if (status === 401) {
          clearSession();
        } else {
          set({
            status: "anonymous",
            error:
              error instanceof Error ? error.message : "Не удалось проверить сессию",
          });
        }
      }
    },

    login: async (email, password) => {
      set({ status: "loading", error: null });
      try {
        const session = await apiLogin(email.trim(), password);
        applySession(session);
        return true;
      } catch (error) {
        set({
          status: "anonymous",
          error: error instanceof Error ? error.message : "Не удалось войти",
        });
        return false;
      }
    },

    register: async (email, password, displayName) => {
      set({ status: "loading", error: null });
      try {
        const session = await apiRegister(email.trim(), password, displayName);
        applySession(session);
        return true;
      } catch (error) {
        set({
          status: "anonymous",
          error: error instanceof Error ? error.message : "Не удалось создать аккаунт",
        });
        return false;
      }
    },

    acceptRefreshToken: async (refreshToken) => {
      set({ status: "loading", error: null });
      setAuthTokens({ accessToken: null, refreshToken });
      try {
        const session = await refreshSession();
        applySession(session);
        return true;
      } catch (error) {
        clearSession();
        set({
          error:
            error instanceof Error ? error.message : "Не удалось войти через OAuth",
        });
        return false;
      }
    },

    logout: async () => {
      const refresh = getRefreshToken();
      try {
        await apiLogout(refresh);
      } catch {
        // Server logout is best-effort; local clearance is authoritative.
      }
      clearSession();
    },
  };
});

// Background refreshes can rotate the access token or discover that the
// refresh token expired. Mirror that into the UI state.
setSessionListener((session) => {
  if (!session) {
    writeRefreshToken(null);
    useAuthStore.setState({ user: null, status: "anonymous" });
    return;
  }
  writeRefreshToken(session.refreshToken);
  useAuthStore.setState({
    user: session.user,
    status: "authenticated",
    error: null,
  });
});
