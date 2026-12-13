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

import {
  barrierSchema,
  carSchema,
  clamp,
  kerbSchema,
  lineSettingsSchema,
  parseCornerMarker,
  parseSegmentInput,
  parseTrackPoint,
  parseValidArray,
  pitLaneSchema,
  runoffSectionSchema,
  structureSchema,
  trackProjectSchema,
  tracksideSchema,
  viewSchema,
} from "../model/schema";
import {
  type Barrier,
  type CornerMarker,
  type KerbSection,
  type RunOffSection,
  type TrackPoint,
  type TrackProject,
  type TrackSegment,
  type TrackStructure,
  type TracksideObject,
} from "../model/types";
import { isUUID, newUUID } from "../utils/ids";

type JsonRecord = Record<string, unknown>;
type Coordinate = [number, number];

export interface GeoJsonImportResult {
  project: TrackProject;
  warnings: string[];
}

export const CURRENT_SCHEMA_VERSION = 1;

function normalizeSchemaVersion(raw: unknown): 1 {
  if (raw === undefined || raw === null) return 1;
  if (raw === CURRENT_SCHEMA_VERSION) return 1;
  throw new Error(`Неподдерживаемая версия проекта: ${String(raw)}`);
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function optionalNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function newId(): string {
  return newUUID();
}

function sanitizeCoordinate(value: unknown): Coordinate | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const lon = value[0];
  const lat = value[1];
  if (
    typeof lon !== "number" ||
    typeof lat !== "number" ||
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    lon < -180 ||
    lon > 180 ||
    lat < -90 ||
    lat > 90
  ) {
    return null;
  }
  return [lon, lat];
}

function normalizePoint(
  raw: unknown,
  usedIds: Set<string>,
): TrackPoint | null {
  const point = parseTrackPoint(raw);
  if (!point) return null;
  let id = point.id;
  if (!id || usedIds.has(id)) id = newId();
  usedIds.add(id);
  return { ...point, id };
}

function normalizeCar(raw: unknown) {
  return carSchema.parse(raw);
}

function normalizeLineSettings(raw: unknown) {
  return lineSettingsSchema.parse(raw);
}

function normalizeKerbs(raw: unknown): KerbSection[] {
  return parseValidArray(raw, kerbSchema).filter(
    (item) => item.endS !== item.startS,
  );
}

function normalizeRunoffs(raw: unknown): RunOffSection[] {
  return parseValidArray(raw, runoffSectionSchema).filter(
    (item): item is RunOffSection =>
      item !== null && item.endS !== item.startS,
  );
}

function normalizeStructures(raw: unknown): TrackStructure[] {
  return parseValidArray(raw, structureSchema).filter(
    (item) => item.endS !== item.startS,
  );
}

function normalizeBarriers(raw: unknown): Barrier[] {
  return parseValidArray(raw, barrierSchema).filter(
    (item): item is Barrier => item !== null,
  );
}

function normalizeTrackside(raw: unknown): TracksideObject[] {
  return parseValidArray(raw, tracksideSchema).filter(
    (item): item is TracksideObject => item !== null,
  );
}

function normalizeSegments(
  raw: unknown,
  points: TrackPoint[],
  closed: boolean,
): TrackSegment[] {
  const indexById = new Map(points.map((point, index) => [point.id, index]));
  const seen = new Set<string>();
  const segments: TrackSegment[] = [];

  for (const item of array(raw)) {
    const parsed = parseSegmentInput(item);
    if (!parsed) continue;
    const fromId = parsed.fromId.trim();
    const toId = parsed.toId.trim();
    const fromIndex = indexById.get(fromId);
    const toIndex = indexById.get(toId);
    if (fromIndex === undefined || toIndex === undefined) continue;
    const adjacent = closed
      ? toIndex === (fromIndex + 1) % points.length
      : toIndex === fromIndex + 1;
    if (!adjacent) continue;

    const segment: TrackSegment = { fromId, toId };
    if (parsed.widthM !== undefined) {
      segment.widthM = clamp(parsed.widthM, 3, 60);
    }
    if (parsed.surface === "asphalt") segment.surface = "asphalt";
    if (parsed.eleOverride !== undefined) {
      segment.eleOverride = parsed.eleOverride;
    }
    if (parsed.bankingOverrideDeg !== undefined) {
      segment.bankingOverrideDeg = clamp(parsed.bankingOverrideDeg, -30, 45);
    }
    if (
      segment.widthM === undefined &&
      segment.surface === undefined &&
      segment.eleOverride === undefined &&
      segment.bankingOverrideDeg === undefined
    ) {
      continue;
    }
    const key = `${fromId}:${toId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    segments.push(segment);
  }
  return segments;
}

function normalizeCorners(raw: unknown): CornerMarker[] {
  return array(raw)
    .filter(isRecord)
    .map((item, index): CornerMarker | null => {
      const corner = parseCornerMarker(item);
      if (!corner) return null;
      const number = text(corner.number, "").trim() || String(index + 1);
      const name = text(corner.name, "").trim();
      return {
        id: corner.id,
        lat: corner.lat,
        lon: corner.lon,
        number,
        ...(name ? { name } : {}),
      };
    })
    .filter((item): item is CornerMarker => item !== null);
}

function normalizePitLane(raw: unknown) {
  return pitLaneSchema.parse(raw);
}

function normalizeView(raw: unknown): TrackProject["view"] {
  return viewSchema.parse(raw);
}

/** Validates an unknown JSON project and fills safe defaults. */
export function normalizeTrackProject(
  raw: unknown,
  fallbackName = "Импортированная трасса",
): TrackProject {
  if (!isRecord(raw)) {
    throw new Error("Файл не содержит объект проекта трассы");
  }

  const usedIds = new Set<string>();
  const points = array(raw.points)
    .map((point) => normalizePoint(point, usedIds))
    .filter((point): point is TrackPoint => point !== null);

  if (points.length < 2) {
    throw new Error("В файле меньше двух корректных точек трассы");
  }

  const closed = flag(raw.closed, false) && points.length >= 3;
  const startS = closed ? optionalNumber(raw.startS) : null;
  const finishS = closed ? optionalNumber(raw.finishS) : null;
  // Legacy local snapshots stored ids like `local`, which the API rejects.
  // Migrate them to a UUID so an old copy can still be saved to the cloud.
  const rawId = text(raw.id, "");
  const projectId = isUUID(rawId) ? rawId : newId();

  // The schema is the source of truth for the persisted shape; parsing the
  // assembled project guarantees no malformed section can leak further.
  return trackProjectSchema.parse({
    id: projectId,
    schemaVersion: normalizeSchemaVersion(raw.schemaVersion),
    name: text(raw.name, fallbackName),
    closed,
    points,
    car: normalizeCar(raw.car),
    startS: startS === null ? null : Math.max(0, startS),
    finishS: finishS === null ? null : Math.max(0, finishS),
    kerbs: normalizeKerbs(raw.kerbs),
    runoffs: normalizeRunoffs(raw.runoffs),
    structures: normalizeStructures(raw.structures),
    segments: normalizeSegments(raw.segments, points, closed),
    barriers: normalizeBarriers(raw.barriers),
    trackside: normalizeTrackside(raw.trackside),
    corners: normalizeCorners(raw.corners),
    pitLane: normalizePitLane(raw.pitLane),
    lineSettings: normalizeLineSettings(raw.lineSettings),
    units: "metric",
    view: normalizeView(raw.view),
  });
}

interface ParsedFeature {
  properties: JsonRecord;
  geometry: JsonRecord | null;
}

interface GeometryTrack {
  coordinates: Coordinate[];
  closed: boolean;
  kind: "line" | "polygon";
}

function parseFeature(raw: unknown): ParsedFeature | null {
  if (!isRecord(raw) || raw.type !== "Feature") return null;
  return {
    properties: isRecord(raw.properties) ? raw.properties : {},
    geometry: isRecord(raw.geometry) ? raw.geometry : null,
  };
}

function coordinateList(value: unknown): Coordinate[] {
  return array(value)
    .map(sanitizeCoordinate)
    .filter((coord): coord is Coordinate => coord !== null);
}

function sameCoordinate(a: Coordinate, b: Coordinate): boolean {
  return Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
}

function geometryTrack(geometry: JsonRecord | null): GeometryTrack | null {
  if (!geometry || typeof geometry.type !== "string") return null;
  const rawCoordinates = geometry.coordinates;

  if (geometry.type === "LineString") {
    const coordinates = coordinateList(rawCoordinates);
    if (coordinates.length < 2) return null;
    const closed = sameCoordinate(coordinates[0], coordinates[coordinates.length - 1]);
    return { coordinates, closed, kind: "line" };
  }

  if (geometry.type === "MultiLineString" && Array.isArray(rawCoordinates)) {
    let best: Coordinate[] = [];
    for (const line of rawCoordinates) {
      const coordinates = coordinateList(line);
      if (coordinates.length > best.length) best = coordinates;
    }
    if (best.length < 2) return null;
    const closed = sameCoordinate(best[0], best[best.length - 1]);
    return { coordinates: best, closed, kind: "line" };
  }

  if (geometry.type === "Polygon" && Array.isArray(rawCoordinates)) {
    const coordinates = coordinateList(rawCoordinates[0]);
    if (coordinates.length < 3) return null;
    return { coordinates, closed: true, kind: "polygon" };
  }

  if (geometry.type === "MultiPolygon" && Array.isArray(rawCoordinates)) {
    let best: Coordinate[] = [];
    for (const polygon of rawCoordinates) {
      if (!Array.isArray(polygon)) continue;
      const coordinates = coordinateList(polygon[0]);
      if (coordinates.length > best.length) best = coordinates;
    }
    if (best.length < 3) return null;
    return { coordinates: best, closed: true, kind: "polygon" };
  }

  return null;
}

function decimate(coordinates: Coordinate[], maxPoints: number): Coordinate[] {
  if (coordinates.length <= maxPoints) return coordinates;
  const step = (coordinates.length - 1) / (maxPoints - 1);
  return Array.from({ length: maxPoints }, (_, index) => {
    return coordinates[Math.round(index * step)];
  });
}

function featureTrack(features: ParsedFeature[]): GeometryTrack | null {
  const candidates = features
    .map((feature) => ({
      layer: text(feature.properties.layer, ""),
      track: geometryTrack(feature.geometry),
    }))
    .filter((item): item is { layer: string; track: GeometryTrack } => item.track !== null);

  const byLayer = (layer: string) =>
    candidates.find((item) => item.layer === layer)?.track ?? null;

  const centerline = byLayer("track-centerline");
  if (centerline) return centerline;
  const racingLine = byLayer("racing-line");
  if (racingLine) return racingLine;
  const trackSurface = byLayer("track-surface");
  if (trackSurface) return trackSurface;

  const lines = candidates.filter(
    (item) => item.track.kind === "line" && item.layer !== "pit-lane",
  );
  if (lines.length > 0) {
    return lines.reduce((best, item) =>
      item.track.coordinates.length > best.track.coordinates.length ? item : best,
    ).track;
  }

  return candidates.find((item) => item.track.kind === "polygon")?.track ?? null;
}

function controlPointProject(
  features: ParsedFeature[],
  fallbackName: string,
): TrackProject | null {
  const controlPoints = features
    .filter((feature) => feature.properties.layer === "control-point")
    .sort((a, b) => {
      const ai = finite(a.properties.index, Number.POSITIVE_INFINITY);
      const bi = finite(b.properties.index, Number.POSITIVE_INFINITY);
      return ai - bi;
    });
  if (controlPoints.length < 2) return null;

  const usedIds = new Set<string>();
  const points: TrackPoint[] = [];
  for (const feature of controlPoints) {
    if (!feature.geometry || feature.geometry.type !== "Point") continue;
    const coordinate = sanitizeCoordinate(feature.geometry.coordinates);
    if (!coordinate) continue;
    const point = normalizePoint(
      {
        ...feature.properties,
        lon: coordinate[0],
        lat: coordinate[1],
      },
      usedIds,
    );
    if (point) points.push(point);
  }
  if (points.length < 2) return null;

  const centerline = features.find(
    (feature) => feature.properties.layer === "track-centerline",
  );
  const closed = flag(
    centerline?.properties.closed,
    points.length > 2 &&
      Math.abs(points[0].lat - points[points.length - 1].lat) < 1e-7 &&
      Math.abs(points[0].lon - points[points.length - 1].lon) < 1e-7,
  );
  const name = text(centerline?.properties.name, fallbackName);
  return normalizeTrackProject(
    {
      name,
      closed,
      points,
    },
    fallbackName,
  );
}

function metaProject(root: JsonRecord, features: ParsedFeature[]): unknown | null {
  if (isRecord(root.f1tb)) {
    const payload = root.f1tb;
    if (isRecord(payload.project)) return payload.project;
    if (Array.isArray(payload.points)) return payload;
  }
  if (Array.isArray(root.points)) return root;

  const meta = features.find(
    (feature) => feature.properties.layer === "track-meta",
  );
  if (meta && isRecord(meta.properties.project)) return meta.properties.project;
  return null;
}

/**
 * Imports our own GeoJSON export (which carries a full `f1tb.project`) and also
 * falls back to the first usable centerline / racing line / polygon geometry.
 */
export function importTrackFromGeoJson(
  textInput: string,
  fallbackName = "Импортированная трасса",
): GeoJsonImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(textInput) as unknown;
  } catch {
    throw new Error("Файл не является корректным JSON");
  }
  if (!isRecord(parsed)) {
    throw new Error("Ожидался GeoJSON FeatureCollection");
  }

  const features = array(parsed.features)
    .map(parseFeature)
    .filter((feature): feature is ParsedFeature => feature !== null);

  const meta = metaProject(parsed, features);
  if (meta) {
    return {
      project: normalizeTrackProject(meta, fallbackName),
      warnings: [],
    };
  }

  const fromControlPoints = controlPointProject(features, fallbackName);
  if (fromControlPoints) {
    return { project: fromControlPoints, warnings: [] };
  }

  const track = featureTrack(features);
  if (!track) {
    throw new Error("В GeoJSON не найдено подходящей линии или полигона трассы");
  }

  let coordinates = track.coordinates;
  if (track.closed && coordinates.length > 2 && sameCoordinate(coordinates[0], coordinates[coordinates.length - 1])) {
    coordinates = coordinates.slice(0, -1);
  }
  const decimated = decimate(coordinates, 140);
  const name = text(parsed.name, fallbackName);
  const usedIds = new Set<string>();
  const points = decimated.map(([lon, lat]) =>
    normalizePoint({ lat, lon, widthM: 12 }, usedIds),
  );
  const cleanPoints = points.filter((point): point is TrackPoint => point !== null);
  const project = normalizeTrackProject(
    {
      name,
      closed: track.closed,
      points: cleanPoints,
      units: "metric",
    },
    fallbackName,
  );
  const warnings = [
    "Импортирована только геометрия: параметры авто и разметка не найдены.",
  ];
  if (coordinates.length > decimated.length) {
    warnings.push(
      `Линия упрощена с ${coordinates.length} до ${decimated.length} контрольных точек.`,
    );
  }
  return { project, warnings };
}
