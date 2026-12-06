import type { TrackProject } from "../model/types";

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8080").replace(/\/$/, "");

let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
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
  token?: string | null;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    options.timeoutMs ?? 15000,
  );

  const headers: Record<string, string> = {
    Accept: "application/json",
    ...options.headers,
  };
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  const token = options.token !== undefined ? options.token : authToken;
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });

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
  token: string;
  expiresAt: string;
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
  return request<HealthResponse>("/api/v1/health", { token: null });
}

export interface ElevationPoint {
  lat: number;
  lon: number;
}

export async function getElevations(points: ElevationPoint[]): Promise<number[]> {
  const data = await request<{ elevations: number[] }>("/api/v1/elevation/batch", {
    method: "POST",
    body: { points },
    token: null,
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
    token: null,
  });
}

export function login(email: string, password: string): Promise<Session> {
  return request<Session>("/api/v1/auth/login", {
    method: "POST",
    body: { email, password },
    token: null,
  });
}

export function logout(): Promise<void> {
  return request<void>("/api/v1/auth/logout", { method: "POST" });
}

export async function me(): Promise<User> {
  const payload = await request<{ user: User }>("/api/v1/auth/me");
  return payload.user;
}

export interface OAuthProviders {
  providers: string[];
}

export function getOAuthProviders(): Promise<OAuthProviders> {
  return request<OAuthProviders>("/api/v1/auth/oauth/providers", { token: null });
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
