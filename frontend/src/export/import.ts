import {
  DEFAULT_CAR,
  DEFAULT_LINE_SETTINGS,
  DEFAULT_PIT_LANE,
  DEFAULT_STRUCTURE_CLEARANCE,
  KERB_SPECS,
  RACING_LINE_MODES,
  RUNOFF_SPECS,
  STRUCTURE_KINDS,
  BARRIER_TYPES,
  TRACKSIDE_KINDS,
  MIN_BARRIER_POINTS,
  MIN_TRACKSIDE_POINTS,
  tracksideHasCapacity,
  type Barrier,
  type BarrierType,
  type CarParams,
  type CornerMarker,
  type ElevationMode,
  type KerbSection,
  type KerbSide,
  type KerbType,
  type LatLon,
  type PitLane,
  type PointType,
  type RacingLineMode,
  type RacingLineSettings,
  type RunOffSection,
  type RunOffSide,
  type RunOffType,
  type TrackPoint,
  type TrackProject,
  type TrackSegment,
  type TrackStructure,
  type TrackStructureKind,
  type TracksideKind,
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

const KERB_TYPES = new Set(Object.keys(KERB_SPECS));
const RUNOFF_TYPES = new Set(Object.keys(RUNOFF_SPECS));
const STRUCTURE_TYPES = new Set(STRUCTURE_KINDS.map((kind) => kind.value));
const LINE_MODES = new Set(RACING_LINE_MODES.map((mode) => mode.value));
const POINT_TYPES = new Set<PointType>(["smooth", "corner", "kink"]);
const ELEVATION_MODES = new Set<ElevationMode>(["terrain", "manual", "relative"]);
const SIDES = new Set<KerbSide>(["left", "right", "both"]);

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function positive(value: unknown, fallback: number): number {
  return Math.max(0, finite(value, fallback));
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
  if (!isRecord(raw)) return null;
  const lat = finite(raw.lat, Number.NaN);
  const lon = finite(raw.lon, Number.NaN);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    lat < -90 ||
    lat > 90 ||
    lon < -180 ||
    lon > 180
  ) {
    return null;
  }

  let id = text(raw.id, "");
  if (!id || usedIds.has(id)) id = newId();
  usedIds.add(id);

  const type = POINT_TYPES.has(raw.type as PointType)
    ? (raw.type as PointType)
    : "smooth";
  const eleMode = ELEVATION_MODES.has(raw.eleMode as ElevationMode)
    ? (raw.eleMode as ElevationMode)
    : "terrain";
  const banking = finite(raw.bankingDeg, 0);

  return {
    id,
    lat,
    lon,
    type,
    eleMode,
    eleManual: optionalNumber(raw.eleManual),
    bankingDeg: Math.max(-45, Math.min(60, banking)),
    widthM: Math.max(1, Math.min(60, positive(raw.widthM, 12))),
    locked: flag(raw.locked, false),
  };
}

function normalizeCar(raw: unknown): CarParams {
  const car = isRecord(raw) ? raw : {};
  return {
    mu: Math.max(0.2, finite(car.mu, DEFAULT_CAR.mu)),
    accel: Math.max(1, finite(car.accel, DEFAULT_CAR.accel)),
    brake: Math.max(1, finite(car.brake, DEFAULT_CAR.brake)),
    vmaxKph: Math.max(20, finite(car.vmaxKph, DEFAULT_CAR.vmaxKph)),
    massKg: Math.max(200, finite(car.massKg, DEFAULT_CAR.massKg)),
    powerKw: Math.max(0, finite(car.powerKw, DEFAULT_CAR.powerKw)),
    downforce: Math.max(0, finite(car.downforce, DEFAULT_CAR.downforce)),
    drag: Math.max(0, finite(car.drag, DEFAULT_CAR.drag)),
  };
}

function normalizeLineSettings(raw: unknown): RacingLineSettings {
  const settings = isRecord(raw) ? raw : {};
  const mode = LINE_MODES.has(settings.mode as RacingLineMode)
    ? (settings.mode as RacingLineMode)
    : DEFAULT_LINE_SETTINGS.mode;
  return {
    mode,
    iterations: Math.max(
      1,
      Math.min(400, Math.round(finite(settings.iterations, DEFAULT_LINE_SETTINGS.iterations))),
    ),
    seed: Math.max(0, Math.round(finite(settings.seed, DEFAULT_LINE_SETTINGS.seed))),
  };
}

function normalizeKerbs(raw: unknown): KerbSection[] {
  return array(raw)
    .filter(isRecord)
    .map((item) => {
      const type: KerbType = KERB_TYPES.has(item.type as string)
        ? (item.type as KerbType)
        : "painted";
      const side: KerbSide = SIDES.has(item.side as KerbSide)
        ? (item.side as KerbSide)
        : "right";
      return {
        id: text(item.id, newId()),
        type,
        side,
        startS: Math.max(0, finite(item.startS, 0)),
        endS: Math.max(0, finite(item.endS, 0)),
      };
    })
    .filter((item) => item.endS !== item.startS);
}

function normalizeRunoffSide(raw: unknown): RunOffSide | undefined {
  if (!isRecord(raw)) return undefined;
  const type: RunOffType = RUNOFF_TYPES.has(raw.type as string)
    ? (raw.type as RunOffType)
    : "asphalt";
  return {
    type,
    widthM: Math.max(0.5, finite(raw.widthM, RUNOFF_SPECS[type].widthM)),
  };
}

function normalizeRunoffs(raw: unknown): RunOffSection[] {
  return array(raw)
    .filter(isRecord)
    .map((item) => {
      const id = text(item.id, newId());
      const startS = Math.max(0, finite(item.startS, 0));
      const endS = Math.max(0, finite(item.endS, 0));

      // New per-side shape.
      if (item.left !== undefined || item.right !== undefined) {
        const left = normalizeRunoffSide(item.left);
        const right = normalizeRunoffSide(item.right);
        if (!left && !right) return null;
        return {
          id,
          startS,
          endS,
          ...(left ? { left } : {}),
          ...(right ? { right } : {}),
        } satisfies RunOffSection;
      }

      // Legacy single-side shape: { type, side, widthM }.
      const type: RunOffType = RUNOFF_TYPES.has(item.type as string)
        ? (item.type as RunOffType)
        : "asphalt";
      const side: KerbSide = SIDES.has(item.side as KerbSide)
        ? (item.side as KerbSide)
        : "right";
      const edge: RunOffSide = {
        type,
        widthM: Math.max(0.5, finite(item.widthM, RUNOFF_SPECS[type].widthM)),
      };
      return {
        id,
        startS,
        endS,
        ...(side === "left" || side === "both" ? { left: { ...edge } } : {}),
        ...(side === "right" || side === "both" ? { right: { ...edge } } : {}),
      } satisfies RunOffSection;
    })
    .filter((item): item is RunOffSection => item !== null && item.endS !== item.startS);
}

function normalizeStructures(raw: unknown): TrackStructure[] {
  return array(raw)
    .filter(isRecord)
    .map((item) => {
      const kind: TrackStructureKind = STRUCTURE_TYPES.has(
        item.kind as TrackStructureKind,
      )
        ? (item.kind as TrackStructureKind)
        : "bridge";
      return {
        id: text(item.id, newId()),
        kind,
        startS: Math.max(0, finite(item.startS, 0)),
        endS: Math.max(0, finite(item.endS, 0)),
        clearanceM: Math.max(
          1,
          finite(item.clearanceM, DEFAULT_STRUCTURE_CLEARANCE[kind]),
        ),
      };
    })
    .filter((item) => item.endS !== item.startS);
}

function normalizeBarriers(raw: unknown): Barrier[] {
  const barrierTypes = new Set<string>(BARRIER_TYPES.map((t) => t.value));
  return array(raw)
    .filter(isRecord)
    .map((item): Barrier | null => {
      const type: BarrierType = barrierTypes.has(item.type as string)
        ? (item.type as BarrierType)
        : "wall";
      const points = array(item.points)
        .filter(isRecord)
        .map((point) => ({
          lat: finite(point.lat, Number.NaN),
          lon: finite(point.lon, Number.NaN),
        }))
        .filter(
          (point) =>
            Number.isFinite(point.lat) &&
            Number.isFinite(point.lon) &&
            point.lat >= -90 &&
            point.lat <= 90 &&
            point.lon >= -180 &&
            point.lon <= 180,
        );
      if (points.length < MIN_BARRIER_POINTS) return null;
      const coordinates: LatLon[] = [];
      for (const point of points) {
        coordinates.push({ lat: point.lat, lon: point.lon });
      }
      return { id: text(item.id, newId()), type, points: coordinates };
    })
    .filter((item): item is Barrier => item !== null);
}

const TRACKSIDE_KIND_VALUES = new Set<string>(TRACKSIDE_KINDS.map((t) => t.value));

function normalizeTrackside(raw: unknown): TracksideObject[] {
  return array(raw)
    .filter(isRecord)
    .map((item): TracksideObject | null => {
      const kind: TracksideKind = TRACKSIDE_KIND_VALUES.has(item.kind as string)
        ? (item.kind as TracksideKind)
        : "stand";
      const coordinates = array(item.points)
        .filter(isRecord)
        .map((point) => ({
          lat: finite(point.lat, Number.NaN),
          lon: finite(point.lon, Number.NaN),
        }))
        .filter(
          (point) =>
            Number.isFinite(point.lat) &&
            Number.isFinite(point.lon) &&
            point.lat >= -90 &&
            point.lat <= 90 &&
            point.lon >= -180 &&
            point.lon <= 180,
        );
      if (coordinates.length < MIN_TRACKSIDE_POINTS) return null;
      const points: LatLon[] = [];
      for (const point of coordinates) {
        points.push({ lat: point.lat, lon: point.lon });
      }
      const object: TracksideObject = {
        id: text(item.id, newId()),
        kind,
        points,
      };
      const capacity = optionalNumber(item.capacity);
      if (tracksideHasCapacity(kind) && capacity !== null) {
        object.capacity = Math.max(0, Math.round(capacity));
      }
      return object;
    })
    .filter((item): item is TracksideObject => item !== null);
}

function normalizeSegments(
  raw: unknown,
  points: TrackPoint[],
  closed: boolean,
): TrackSegment[] {
  const indexById = new Map(points.map((point, index) => [point.id, index]));
  const seen = new Set<string>();
  return array(raw)
    .filter(isRecord)
    .map((item): TrackSegment | null => {
      const fromId = text(item.fromId, "").trim();
      const toId = text(item.toId, "").trim();
      const fromIndex = indexById.get(fromId);
      const toIndex = indexById.get(toId);
      if (fromIndex === undefined || toIndex === undefined) return null;
      const adjacent = closed
        ? toIndex === (fromIndex + 1) % points.length
        : toIndex === fromIndex + 1;
      if (!adjacent) return null;

      const segment: TrackSegment = { fromId, toId };
      const width = optionalNumber(item.widthM);
      if (width !== null) segment.widthM = Math.max(3, Math.min(60, width));
      if (item.surface === "asphalt") segment.surface = "asphalt";
      const ele = optionalNumber(item.eleOverride);
      if (ele !== null) segment.eleOverride = ele;
      const banking = optionalNumber(item.bankingOverrideDeg);
      if (banking !== null) {
        segment.bankingOverrideDeg = Math.max(-30, Math.min(45, banking));
      }
      if (
        segment.widthM === undefined &&
        segment.surface === undefined &&
        segment.eleOverride === undefined &&
        segment.bankingOverrideDeg === undefined
      ) {
        return null;
      }
      const key = `${fromId}:${toId}`;
      if (seen.has(key)) return null;
      seen.add(key);
      return segment;
    })
    .filter((item): item is TrackSegment => item !== null);
}

function normalizeCorners(raw: unknown): CornerMarker[] {
  return array(raw)
    .filter(isRecord)
    .map((item, index): CornerMarker | null => {
      const lat = finite(item.lat, Number.NaN);
      const lon = finite(item.lon, Number.NaN);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        lat < -90 ||
        lat > 90 ||
        lon < -180 ||
        lon > 180
      ) {
        return null;
      }
      const number = text(item.number, "").trim() || String(index + 1);
      const name = text(item.name, "").trim();
      return {
        id: text(item.id, newId()),
        lat,
        lon,
        number,
        ...(name ? { name } : {}),
      };
    })
    .filter((item): item is CornerMarker => item !== null);
}

function normalizePitLane(raw: unknown): PitLane {
  if (!isRecord(raw)) return { ...DEFAULT_PIT_LANE, points: [] };
  const points = array(raw.points)
    .filter(isRecord)
    .map((point) => ({
      id: text(point.id, newId()),
      lat: finite(point.lat, Number.NaN),
      lon: finite(point.lon, Number.NaN),
    }))
    .filter(
      (point) =>
        Number.isFinite(point.lat) &&
        Number.isFinite(point.lon) &&
        point.lat >= -90 &&
        point.lat <= 90 &&
        point.lon >= -180 &&
        point.lon <= 180,
    );
  const limiter = optionalNumber(raw.limiterStartM);
  return {
    points,
    speedLimitKph: Math.max(
      10,
      Math.min(200, finite(raw.speedLimitKph, DEFAULT_PIT_LANE.speedLimitKph)),
    ),
    limiterStartM: limiter === null ? null : Math.max(0, limiter),
  };
}

function normalizeView(raw: unknown): TrackProject["view"] | undefined {
  if (!isRecord(raw) || !Array.isArray(raw.center) || raw.center.length < 2) {
    return undefined;
  }
  const lon = raw.center[0];
  const lat = raw.center[1];
  const zoom = raw.zoom;
  if (
    typeof lon !== "number" ||
    typeof lat !== "number" ||
    typeof zoom !== "number" ||
    !Number.isFinite(lon) ||
    !Number.isFinite(lat) ||
    !Number.isFinite(zoom)
  ) {
    return undefined;
  }
  return { center: [lon, lat], zoom };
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

  return {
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
  };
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
