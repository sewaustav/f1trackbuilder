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
}

interface LocalProjectRecord extends LocalProjectMeta {
  project: TrackProject;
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

export function saveCurrentProject(project: TrackProject): void {
  try {
    writeJson(CURRENT_KEY, {
      savedAt: new Date().toISOString(),
      project,
    });
  } catch {
    // Quota / private mode: autosave is best-effort.
  }
}

export function loadCurrentProject(): TrackProject | null {
  const payload = readJson(CURRENT_KEY);
  if (!isRecord(payload) || !isRecord(payload.project)) return null;
  try {
    return normalizeTrackProject(payload.project, "Восстановленная трасса");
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
    .map(({ id, name, savedAt, points, closed }) => ({
      id,
      name,
      savedAt,
      points,
      closed,
    }))
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}

export function saveLocalProject(project: TrackProject): LocalProjectMeta {
  const record: LocalProjectRecord = {
    id:
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `local-${Date.now().toString(36)}`,
    name: project.name.trim() || "Локальная трасса",
    savedAt: new Date().toISOString(),
    points: project.points.length,
    closed: project.closed,
    project: JSON.parse(JSON.stringify(project)) as TrackProject,
  };

  let next = [
    record,
    ...readSaved().filter((item) => item.name !== record.name),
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
      };
    } catch {
      if (next.length <= 1) break;
      next = next.slice(0, Math.max(1, next.length - 2));
    }
  }
  throw new Error("Не удалось сохранить локально: хранилище браузера заполнено");
}

export function loadLocalProject(id: string): TrackProject | null {
  const record = readSaved().find((item) => item.id === id);
  if (!record) return null;
  try {
    return normalizeTrackProject(record.project, record.name);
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
