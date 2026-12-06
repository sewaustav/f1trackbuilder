import { create } from "zustand";

import {
  me,
  login as apiLogin,
  logout as apiLogout,
  register as apiRegister,
  setAuthToken,
  type User,
} from "../api/client";

const TOKEN_KEY = "f1tb.auth.token";

export type AuthStatus = "idle" | "loading" | "authenticated" | "anonymous";

function readToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function writeToken(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token) window.localStorage.setItem(TOKEN_KEY, token);
    else window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Private mode / quota: the in-memory session still works.
  }
}

const initialToken = readToken();
setAuthToken(initialToken);

interface AuthStore {
  user: User | null;
  token: string | null;
  status: AuthStatus;
  error: string | null;
  restore: () => Promise<void>;
  login: (email: string, password: string) => Promise<boolean>;
  register: (
    email: string,
    password: string,
    displayName?: string,
  ) => Promise<boolean>;
  acceptToken: (token: string) => Promise<boolean>;
  logout: () => Promise<void>;
  clearError: () => void;
}

export const useAuthStore = create<AuthStore>((set, get) => {
  const applySession = (token: string, user: User) => {
    setAuthToken(token);
    writeToken(token);
    set({ token, user, status: "authenticated", error: null });
  };

  const clearSession = () => {
    setAuthToken(null);
    writeToken(null);
    set({ token: null, user: null, status: "anonymous" });
  };

  return {
    user: null,
    token: initialToken,
    status: "idle",
    error: null,

    clearError: () => set({ error: null }),

    restore: async () => {
      const token = get().token ?? readToken();
      if (!token) {
        set({ status: "anonymous" });
        return;
      }
      setAuthToken(token);
      set({ status: "loading" });
      try {
        const user = await me();
        set({ token, user, status: "authenticated", error: null });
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
        applySession(session.token, session.user);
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
        applySession(session.token, session.user);
        return true;
      } catch (error) {
        set({
          status: "anonymous",
          error: error instanceof Error ? error.message : "Не удалось создать аккаунт",
        });
        return false;
      }
    },

    acceptToken: async (token) => {
      set({ status: "loading", error: null });
      try {
        setAuthToken(token);
        const user = await me();
        applySession(token, user);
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
      try {
        await apiLogout();
      } catch {
        // Server logout is best-effort; local clearance is authoritative.
      }
      clearSession();
    },
  };
});
