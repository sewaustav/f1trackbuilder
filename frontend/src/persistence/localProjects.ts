import { normalizeTrackProject } from "../export/import";
import type { TrackProject } from "../model/types";

const CURRENT_KEY = "f1tb.project.current";
const SAVED_KEY = "f1tb.project.saved";
const MAX_SAVED = 8;

export interface LocalProjectMeta {
  id: string;
  name: string;
  savedAt: string;
  points: number;
  closed: boolean;
  revision: number | null;
}

interface LocalProjectRecord extends LocalProjectMeta {
  project: TrackProject;
}

export interface LoadedLocalProject {
  project: TrackProject;
  revision: number | null;
}

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readJson(key: string): unknown {
  const store = storage();
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  const store = storage();
  if (!store) return;
  store.setItem(key, JSON.stringify(value));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readRevision(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0
    ? value
    : null;
}

function readRecord(value: unknown): LocalProjectRecord | null {
  if (!isRecord(value)) return null;
  if (typeof value.id !== "string" || !isRecord(value.project)) return null;
  const project = value.project;
  const points = Array.isArray(project.points) ? project.points.length : 0;
  if (points < 2) return null;
  return {
    id: value.id,
    name:
      typeof value.name === "string" && value.name.trim().length > 0
        ? value.name
        : "Локальная трасса",
    savedAt:
      typeof value.savedAt === "string" ? value.savedAt : new Date(0).toISOString(),
    points,
    closed: project.closed === true,
    revision: readRevision(value.revision),
    project: value.project as unknown as TrackProject,
  };
}

function readSaved(): LocalProjectRecord[] {
  const raw = readJson(SAVED_KEY);
  if (!Array.isArray(raw)) return [];
  return raw
    .map(readRecord)
    .filter((record): record is LocalProjectRecord => record !== null);
}

export function saveCurrentProject(
  project: TrackProject,
  revision: number | null,
): void {
  try {
    writeJson(CURRENT_KEY, {
      savedAt: new Date().toISOString(),
      revision,
      project,
    });
  } catch {
    // Quota / private mode: autosave is best-effort.
  }
}

export function loadCurrentProject(): LoadedLocalProject | null {
  const payload = readJson(CURRENT_KEY);
  if (!isRecord(payload) || !isRecord(payload.project)) return null;
  try {
    return {
      project: normalizeTrackProject(payload.project, "Восстановленная трасса"),
      revision: readRevision(payload.revision),
    };
  } catch {
    return null;
  }
}

export function clearCurrentProject(): void {
  const store = storage();
  if (!store) return;
  try {
    store.removeItem(CURRENT_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function listLocalProjects(): LocalProjectMeta[] {
  return readSaved()
    .map(({ id, name, savedAt, points, closed, revision }) => ({
      id,
      name,
      savedAt,
      points,
      closed,
      revision,
    }))
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export function saveLocalProject(
  project: TrackProject,
  revision: number | null,
): LocalProjectMeta {
  const record: LocalProjectRecord = {
    id: project.id,
    name: project.name.trim() || "Локальная трасса",
    savedAt: new Date().toISOString(),
    points: project.points.length,
    closed: project.closed,
    revision,
    project: JSON.parse(JSON.stringify(project)) as TrackProject,
  };

  let next = [
    record,
    ...readSaved().filter((item) => item.id !== record.id && item.name !== record.name),
  ].slice(0, MAX_SAVED);

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      writeJson(SAVED_KEY, next);
      return {
        id: record.id,
        name: record.name,
        savedAt: record.savedAt,
        points: record.points,
        closed: record.closed,
        revision: record.revision,
      };
    } catch {
      if (next.length <= 1) break;
      next = next.slice(0, Math.max(1, next.length - 2));
    }
  }
  throw new Error("Не удалось сохранить локально: хранилище браузера заполнено");
}

export function loadLocalProject(id: string): LoadedLocalProject | null {
  const record = readSaved().find((item) => item.id === id);
  if (!record) return null;
  try {
    return {
      project: normalizeTrackProject(record.project, record.name),
      revision: record.revision,
    };
  } catch {
    return null;
  }
}

export function deleteLocalProject(id: string): void {
  const next = readSaved().filter((item) => item.id !== id);
  try {
    writeJson(SAVED_KEY, next);
  } catch {
    // Ignore storage errors.
  }
}
