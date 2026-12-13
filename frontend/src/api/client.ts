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

import type { TrackProject } from "../model/types";

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8080").replace(/\/$/, "");

let accessToken: string | null = null;
let refreshToken: string | null = null;
let refreshInFlight: Promise<Session> | null = null;
let sessionListener: ((session: Session | null) => void) | null = null;

export interface AuthTokens {
  accessToken: string | null;
  refreshToken: string | null;
}

/**
 * Access tokens live in memory; only the refresh token is persisted by the
 * auth store. A page reload therefore performs one refresh request instead of
 * keeping a long-lived bearer credential in localStorage.
 */
export function setAuthTokens(tokens: AuthTokens | null): void {
  accessToken = tokens?.accessToken ?? null;
  refreshToken = tokens?.refreshToken ?? null;
}

export function getRefreshToken(): string | null {
  return refreshToken;
}

/** Lets the auth store react when a background refresh succeeds or expires. */
export function setSessionListener(
  listener: ((session: Session | null) => void) | null,
): void {
  sessionListener = listener;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly current: ServerProject | null;

  constructor(
    message: string,
    status: number,
    code: string | null = null,
    current: ServerProject | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.current = current;
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  auth?: boolean;
  skipRefresh?: boolean;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 15000,
  );

  const useAuth = options.auth !== false;
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...options.headers,
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (useAuth && accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });

    // Access tokens are short-lived. Retry once with a fresh one; the retried
    // request was rejected by auth middleware, so it is safe for POST too.
    if (res.status === 401 && useAuth && !options.skipRefresh && refreshToken) {
      await refreshSession();
      return await request<T>(path, { ...options, skipRefresh: true });
    }

    if (!res.ok) {
      let payload: unknown = null;
      try {
        payload = await res.json();
      } catch {
        // Non-JSON error body.
      }
      const record =
        typeof payload === "object" && payload !== null
          ? (payload as Record<string, unknown>)
          : {};
      throw new ApiError(
        typeof record.message === "string"
          ? record.message
          : `API ${res.status}`,
        res.status,
        typeof record.error === "string" ? record.error : null,
        isServerProject(record.current) ? record.current : null,
      );
    }

    if (res.status === 204) {
      return undefined as T;
    }
    return (await res.json()) as T;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new ApiError("Превышено время ожидания ответа API", 0, "timeout");
    }
    throw new ApiError(
      error instanceof Error ? error.message : "Не удалось связаться с API",
      0,
      "network",
    );
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Exchanges the stored refresh token for a new access token. Concurrent 401s
 * share one request so the rotated access token is not invalidated by itself.
 */
export function refreshSession(): Promise<Session> {
  if (!refreshToken) {
    return Promise.reject(new ApiError("Сессия истекла", 401, "unauthorized"));
  }
  if (refreshInFlight) {
    return refreshInFlight;
  }

  const currentRefreshToken = refreshToken;
  const pending = (async () => {
    const session = await request<Session>("/api/v1/auth/refresh", {
      method: "POST",
      body: { refreshToken: currentRefreshToken },
      auth: false,
      skipRefresh: true,
    });
    accessToken = session.accessToken;
    refreshToken = session.refreshToken;
    sessionListener?.(session);
    return session;
  })().catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 401) {
      accessToken = null;
      refreshToken = null;
      sessionListener?.(null);
    }
    throw error;
  });

  refreshInFlight = pending;
  const clearInFlight = () => {
    if (refreshInFlight === pending) refreshInFlight = null;
  };
  pending.then(clearInFlight, clearInFlight);
  return pending;
}

function isServerProject(value: unknown): value is ServerProject {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Record<string, unknown>).id === "string" &&
    typeof (value as Record<string, unknown>).revision === "number"
  );
}

export interface User {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
  updatedAt: string;
}

export interface Session {
  accessToken: string;
  accessExpiresAt: string;
  refreshToken: string;
  refreshExpiresAt: string;
  user: User;
}

export interface ServerProject {
  id: string;
  ownerId?: string;
  name: string;
  data: TrackProject;
  revision: number;
  schemaVersion: number;
  visibility: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectSummary {
  id: string;
  name: string;
  revision: number;
  schemaVersion: number;
  points: number;
  closed: boolean;
  visibility: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectList {
  projects: ProjectSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface HealthResponse {
  status: string;
  database: string;
  uptime: string;
}

export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>("/api/v1/health", { auth: false });
}

export interface ElevationPoint {
  lat: number;
  lon: number;
}

export async function getElevations(points: ElevationPoint[]): Promise<number[]> {
  const data = await request<{ elevations: number[] }>("/api/v1/elevation/batch", {
    method: "POST",
    body: { points },
    auth: false,
  });
  return data.elevations;
}

export function register(
  email: string,
  password: string,
  displayName?: string,
): Promise<Session> {
  return request<Session>("/api/v1/auth/register", {
    method: "POST",
    body: { email, password, displayName: displayName ?? "" },
    auth: false,
  });
}

export function login(email: string, password: string): Promise<Session> {
  return request<Session>("/api/v1/auth/login", {
    method: "POST",
    body: { email, password },
    auth: false,
  });
}

export function logout(refresh?: string | null): Promise<void> {
  const token = refresh ?? null;
  return request<void>("/api/v1/auth/logout", {
    method: "POST",
    body: token ? { refreshToken: token } : undefined,
    auth: token === null,
  });
}

export async function me(): Promise<User> {
  const payload = await request<{ user: User }>("/api/v1/auth/me");
  return payload.user;
}

export interface OAuthProviders {
  providers: string[];
}

export function getOAuthProviders(): Promise<OAuthProviders> {
  return request<OAuthProviders>("/api/v1/auth/oauth/providers", { auth: false });
}

/** Full-page navigation target that starts the provider redirect flow. */
export function oauthStartURL(provider: string): string {
  return `${API_BASE}/api/v1/auth/oauth/${encodeURIComponent(provider)}/start`;
}

export function listProjects(limit = 50, offset = 0): Promise<ProjectList> {
  return request<ProjectList>(
    `/api/v1/projects?limit=${limit}&offset=${offset}`,
  );
}

export function getProject(id: string): Promise<ServerProject> {
  return request<ServerProject>(`/api/v1/projects/${id}`);
}

export function putProject(
  id: string,
  project: TrackProject,
  ifMatch: string,
): Promise<ServerProject> {
  return request<ServerProject>(`/api/v1/projects/${id}`, {
    method: "PUT",
    headers: { "If-Match": ifMatch },
    body: { name: project.name, data: project },
  });
}

export function deleteProject(id: string, ifMatch: string): Promise<void> {
  return request<void>(`/api/v1/projects/${id}`, {
    method: "DELETE",
    headers: { "If-Match": ifMatch },
  });
}

export { API_BASE };
