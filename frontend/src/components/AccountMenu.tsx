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

import { useEffect, useState, type FormEvent } from "react";

import { getOAuthProviders, oauthStartURL } from "../api/client";
import { useUiStore } from "../app/uiStore";
import { useAuthStore } from "../auth/store";

const PROVIDER_LABELS: Record<string, string> = {
  google: "Google",
  github: "GitHub",
};

type Mode = "login" | "register";

export function AccountMenu() {
  const user = useAuthStore((s) => s.user);
  const status = useAuthStore((s) => s.status);
  const error = useAuthStore((s) => s.error);
  const login = useAuthStore((s) => s.login);
  const register = useAuthStore((s) => s.register);
  const logout = useAuthStore((s) => s.logout);
  const clearError = useAuthStore((s) => s.clearError);

  const autoSync = useUiStore((s) => s.autoSync);
  const setAutoSync = useUiStore((s) => s.setAutoSync);

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [providers, setProviders] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    getOAuthProviders()
      .then((result) => {
        if (alive) setProviders(result.providers);
      })
      .catch(() => {
        if (alive) setProviders([]);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    clearError();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const ok =
      mode === "login"
        ? await login(email, password)
        : await register(email, password, displayName);
    if (ok) {
      setPassword("");
      close();
    }
  };

  if (user) {
    return (
      <div className="account-menu">
        <button
          type="button"
          className="ghost-button account-button"
          onClick={() => setOpen((value) => !value)}
          title={user.email}
        >
          {user.displayName || user.email}
        </button>
        {open && (
          <div className="account-dropdown">
            <div className="account-email">{user.email}</div>
            <label className="account-option">
              <input
                type="checkbox"
                checked={autoSync}
                onChange={(event) => setAutoSync(event.target.checked)}
              />
              Автосинхронизация
            </label>
            <p className="account-hint">
              По умолчанию выключена. При закрытии с несохранёнными изменениями
              браузер предложит подтвердить выход.
            </p>
            <button
              type="button"
              className="ghost-button"
              onClick={() => {
                close();
                void logout();
              }}
            >
              Выйти
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="account-menu">
      <button
        type="button"
        className="ghost-button"
        onClick={() => setOpen(true)}
        disabled={status === "loading"}
      >
        {status === "loading" ? "…" : "Войти"}
      </button>

      {open && (
        <div className="auth-overlay" role="presentation" onClick={close}>
          <div
            className="auth-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Вход в аккаунт"
            onClick={(event) => event.stopPropagation()}
          >
            <header className="auth-header">
              <h2>{mode === "login" ? "Вход" : "Регистрация"}</h2>
              <button type="button" className="auth-close" onClick={close}>
                ×
              </button>
            </header>

            <div className="segmented auth-tabs">
              <button
                type="button"
                className={mode === "login" ? "active" : ""}
                onClick={() => {
                  setMode("login");
                  clearError();
                }}
              >
                Вход
              </button>
              <button
                type="button"
                className={mode === "register" ? "active" : ""}
                onClick={() => {
                  setMode("register");
                  clearError();
                }}
              >
                Регистрация
              </button>
            </div>

            <form className="auth-form" onSubmit={(event) => void submit(event)}>
              <label>
                Email
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </label>
              {mode === "register" && (
                <label>
                  Отображаемое имя
                  <input
                    type="text"
                    autoComplete="nickname"
                    maxLength={80}
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                  />
                </label>
              )}
              <label>
                Пароль
                <input
                  type="password"
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                  required
                  minLength={8}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </label>

              {error && <p className="auth-error">{error}</p>}

              <button
                type="submit"
                className="primary-button"
                disabled={status === "loading"}
              >
                {status === "loading"
                  ? "Подождите…"
                  : mode === "login"
                    ? "Войти"
                    : "Создать аккаунт"}
              </button>
            </form>

            {providers.length > 0 && (
              <div className="auth-oauth">
                <span>или через</span>
                {providers.map((provider) => (
                  <button
                    key={provider}
                    type="button"
                    className="ghost-button"
                    onClick={() => {
                      window.location.href = oauthStartURL(provider);
                    }}
                  >
                    {PROVIDER_LABELS[provider] ?? provider}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
