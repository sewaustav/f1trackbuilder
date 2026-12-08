import type {
  Feature,
  FeatureCollection,
  LineString,
  Point,
  Polygon,
} from "geojson";

import {
  KERB_SPECS,
  RUNOFF_SPECS,
  type Barrier,
  type BarrierType,
  type KerbSection,
  type KerbSide,
  type KerbType,
  type RunOffSection,
  type RunOffType,
  type TrackStructure,
  type TrackStructureKind,
  type TracksideObject,
} from "../model/types";

const DEG = Math.PI / 180;
const M_PER_DEG_LAT = 110540;
const M_PER_DEG_LON_EQ = 111320;

export interface ShapeStation {
  lat: number;
  lon: number;
  headingDeg: number;
  widthM: number;
  radiusM: number;
  gradePct: number;
  bankingDeg: number;
  s: number;
}

export interface TrackSegmentProperties {
  grade: number;
  banking: number;
  s: number;
}

/** Number of unique stations (the last closed sample duplicates the first). */
export function stationCount(n: number, closed: boolean): number {
  return closed && n > 1 ? n - 1 : n;
}

/** Moves a point along a compass bearing by `distanceM`. */
export function moveLatLon(
  lat: number,
  lon: number,
  bearing: number,
  distanceM: number,
): { lat: number; lon: number } {
  const rad = bearing * DEG;
  const north = Math.cos(rad) * distanceM;
  const east = Math.sin(rad) * distanceM;
  return {
    lat: lat + north / M_PER_DEG_LAT,
    lon: lon + east / (M_PER_DEG_LON_EQ * Math.cos(lat * DEG)),
  };
}

/**
 * Offsets a station along its right-hand normal. Positive `offsetM` is the
 * right side of the direction of travel.
 */
export function offsetLatLon(
  lat: number,
  lon: number,
  headingDeg: number,
  offsetM: number,
): { lat: number; lon: number } {
  const rad = headingDeg * DEG;
  const north = -Math.sin(rad) * offsetM;
  const east = Math.cos(rad) * offsetM;
  return {
    lat: lat + north / M_PER_DEG_LAT,
    lon: lon + east / (M_PER_DEG_LON_EQ * Math.cos(lat * DEG)),
  };
}

/**
 * Half width actually usable at a station. Tight radii are limited so the
 * left/right offset curves do not invert and fold the polygon over itself.
 */
export function safeHalfWidth(station: ShapeStation): number {
  const half = Math.max(1, station.widthM * 0.5);
  if (!Number.isFinite(station.radiusM) || station.radiusM <= 0) return half;
  return Math.max(0.8, Math.min(half, station.radiusM * 0.85));
}

export function stationEdges(station: ShapeStation): {
  left: [number, number];
  right: [number, number];
} {
  const half = safeHalfWidth(station);
  const right = offsetLatLon(station.lat, station.lon, station.headingDeg, half);
  const left = offsetLatLon(station.lat, station.lon, station.headingDeg, -half);
  return {
    left: [left.lon, left.lat],
    right: [right.lon, right.lat],
  };
}

/** Closed ring of the real-width track surface, in lon/lat order. */
export function buildTrackPolygon(
  stations: ShapeStation[],
  closed: boolean,
): [number, number][] {
  const n = stations.length;
  if (n < 2) return [];
  // For closed tracks the final station duplicates the first one, so using all
  // stations here closes the ribbon without leaving a gap at the seam.
  const right: [number, number][] = [];
  const left: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const edges = stationEdges(stations[i]);
    right.push(edges.right);
    left.push(edges.left);
  }
  const ring = [...right, ...left.reverse()];
  if (closed) ring.push(ring[0]);
  return ring;
}

/**
 * Splits the track surface into per-station quads so the fill can be coloured
 * by grade or banking with a data-driven expression.
 */
export function buildTrackSegments(
  stations: ShapeStation[],
  _closed: boolean,
): FeatureCollection<Polygon, TrackSegmentProperties> {
  const n = stations.length;
  const features: Feature<Polygon, TrackSegmentProperties>[] = [];
  if (n < 2) return { type: "FeatureCollection", features };

  // Consecutive stations cover the whole ribbon; for closed tracks the last
  // station duplicates the first one, so no modulo wrap is needed.
  for (let i = 0; i < n - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    const ea = stationEdges(a);
    const eb = stationEdges(b);
    features.push({
      type: "Feature",
      properties: {
        grade: (a.gradePct + b.gradePct) * 0.5,
        banking: (a.bankingDeg + b.bankingDeg) * 0.5,
        s: (a.s + b.s) * 0.5,
      },
      geometry: {
        type: "Polygon",
        coordinates: [[ea.right, eb.right, eb.left, ea.left, ea.right]],
      },
    });
  }
  return { type: "FeatureCollection", features };
}

function stationIndexAtS(
  stations: ShapeStation[],
  closed: boolean,
  s: number,
): number {
  const count = stationCount(stations.length, closed);
  if (count < 1) return -1;
  const origin = stations[0].s;
  const length = stations[count - 1].s - origin;
  if (!(length > 0)) return 0;
  const target = origin + (((s - origin) % length) + length) % length;

  let index = 0;
  let best = Infinity;
  for (let i = 0; i < count; i++) {
    const d = Math.abs(stations[i].s - target);
    if (d < best) {
      best = d;
      index = i;
    }
  }
  return index;
}

/** Transverse line spanning the real track width at distance `s`. */
export function buildTimingLine(
  stations: ShapeStation[],
  closed: boolean,
  s: number | null,
): FeatureCollection<LineString> {
  const empty: FeatureCollection<LineString> = { type: "FeatureCollection", features: [] };
  if (!closed || s === null || stations.length < 2) return empty;
  const index = stationIndexAtS(stations, closed, s);
  if (index < 0) return empty;

  const station = stations[index];
  const half = safeHalfWidth(station);
  const a = offsetLatLon(station.lat, station.lon, station.headingDeg, half);
  const b = offsetLatLon(station.lat, station.lon, station.headingDeg, -half);
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: [
            [a.lon, a.lat],
            [b.lon, b.lat],
          ],
        },
      },
    ],
  };
}

/** Backwards-compatible alias. */
export function buildStartFinishLine(
  stations: ShapeStation[],
  closed: boolean,
  startS: number | null,
): FeatureCollection<LineString> {
  return buildTimingLine(stations, closed, startS);
}

export interface TimingMarkerProperties {
  label: string;
  kind: "start" | "finish";
}

/** Point markers used for the START / FINISH labels above the timing lines. */
export function buildTimingMarkers(
  stations: ShapeStation[],
  closed: boolean,
  startS: number | null,
  finishS: number | null,
): FeatureCollection<Point, TimingMarkerProperties> {
  const features: Feature<Point, TimingMarkerProperties>[] = [];
  if (!closed || stations.length < 2) {
    return { type: "FeatureCollection", features };
  }
  const add = (s: number | null, kind: "start" | "finish", label: string) => {
    if (s === null) return;
    const index = stationIndexAtS(stations, closed, s);
    if (index < 0) return;
    const st = stations[index];
    features.push({
      type: "Feature",
      properties: { label, kind },
      geometry: { type: "Point", coordinates: [st.lon, st.lat] },
    });
  };
  add(startS, "start", "СТАРТ");
  add(finishS, "finish", "ФИНИШ");
  return { type: "FeatureCollection", features };
}

function sampleStations(
  stations: ShapeStation[],
  closed: boolean,
  spacingM: number,
): ShapeStation[] {
  const count = stationCount(stations.length, closed);
  if (count < 2) return [];
  const out: ShapeStation[] = [];
  let lastS = -Infinity;
  for (let i = 0; i < count; i++) {
    const st = stations[i];
    if (st.s - lastS >= spacingM || i === 0) {
      out.push(st);
      lastS = st.s;
    }
  }
  return out;
}

/** Chevrons pointing in the uphill direction (downhill arrows are reversed). */
export function buildGradeChevrons(
  stations: ShapeStation[],
  closed: boolean,
  spacingM = 70,
): FeatureCollection<LineString> {
  const features: Feature<LineString, { grade: number }>[] = [];
  for (const st of sampleStations(stations, closed, spacingM)) {
    if (Math.abs(st.gradePct) < 2) continue;
    const dir = st.gradePct >= 0 ? st.headingDeg : (st.headingDeg + 180) % 360;
    const tip = moveLatLon(st.lat, st.lon, dir, 5);
    const backLeft = moveLatLon(st.lat, st.lon, (dir + 180 + 42) % 360, 5.5);
    const backRight = moveLatLon(st.lat, st.lon, (dir + 180 - 42 + 360) % 360, 5.5);
    features.push({
      type: "Feature",
      properties: { grade: st.gradePct },
      geometry: {
        type: "LineString",
        coordinates: [
          [backLeft.lon, backLeft.lat],
          [tip.lon, tip.lat],
          [backRight.lon, backRight.lat],
        ],
      },
    });
  }
  return { type: "FeatureCollection", features };
}

/** Sparse labels on steep sections, e.g. `+8%` / `−6%`. */
export function buildGradeLabels(
  stations: ShapeStation[],
  closed: boolean,
  spacingM = 150,
): FeatureCollection<Point, { label: string }> {
  const features: Feature<Point, { label: string }>[] = [];
  for (const st of sampleStations(stations, closed, spacingM)) {
    if (Math.abs(st.gradePct) < 4) continue;
    const sign = st.gradePct > 0 ? "+" : "-";
    features.push({
      type: "Feature",
      properties: { label: `${sign}${Math.round(Math.abs(st.gradePct))}%` },
      geometry: { type: "Point", coordinates: [st.lon, st.lat] },
    });
  }
  return { type: "FeatureCollection", features };
}

/** Transverse camber ticks every few metres. */
export function buildBankingTicks(
  stations: ShapeStation[],
  closed: boolean,
  spacingM = 26,
): FeatureCollection<LineString, { banking: number }> {
  const features: Feature<LineString, { banking: number }>[] = [];
  for (const st of sampleStations(stations, closed, spacingM)) {
    const half = safeHalfWidth(st);
    const a = offsetLatLon(st.lat, st.lon, st.headingDeg, half);
    const b = offsetLatLon(st.lat, st.lon, st.headingDeg, -half);
    features.push({
      type: "Feature",
      properties: { banking: st.bankingDeg },
      geometry: {
        type: "LineString",
        coordinates: [
          [a.lon, a.lat],
          [b.lon, b.lat],
        ],
      },
    });
  }
  return { type: "FeatureCollection", features };
}

/**
 * Dashed line along the low edge of each banked station segment. A positive
 * banking angle lowers the right-hand edge.
 */
export function buildLowEdge(
  stations: ShapeStation[],
  _closed: boolean,
): FeatureCollection<LineString, { banking: number }> {
  const features: Feature<LineString, { banking: number }>[] = [];
  const n = stations.length;
  if (n < 2) return { type: "FeatureCollection", features };

  for (let i = 0; i < n - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    if (Math.abs(a.bankingDeg) < 0.75 && Math.abs(b.bankingDeg) < 0.75) continue;
    if (Math.sign(a.bankingDeg) !== Math.sign(b.bankingDeg)) continue;
    const side = a.bankingDeg > 0 ? 1 : -1;
    const pa = offsetLatLon(a.lat, a.lon, a.headingDeg, safeHalfWidth(a) * side);
    const pb = offsetLatLon(b.lat, b.lon, b.headingDeg, safeHalfWidth(b) * side);
    features.push({
      type: "Feature",
      properties: { banking: (a.bankingDeg + b.bankingDeg) * 0.5 },
      geometry: {
        type: "LineString",
        coordinates: [
          [pa.lon, pa.lat],
          [pb.lon, pb.lat],
        ],
      },
    });
  }
  return { type: "FeatureCollection", features };
}

export interface DistanceRange {
  startS: number;
  endS: number;
}

/**
 * Stations inside a distance range, kept in travel order. A range with
 * `endS < startS` wraps through the finish line on closed circuits.
 */
export interface BarrierShapeProperties {
  id: string;
  type: BarrierType;
}

/** Position on the centerline (lat/lon) at a given distance from the start. */
function positionAtDistance(
  stations: ShapeStation[],
  closed: boolean,
  s: number,
): { lat: number; lon: number } | null {
  if (stations.length === 0) return null;
  const length = stations[stations.length - 1].s;
  if (!Number.isFinite(length) || length <= 0) return null;
  const count = closed && stations.length > 1 ? stations.length - 1 : stations.length;
  const lastStation = stations[count - 1];
  let target = s;
  const turns = Math.floor(s / lastStation.s);
  if (closed && turns > 0) target = s - turns * lastStation.s;
  target = Math.max(0, Math.min(target, lastStation.s));

  let bestIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < count; i++) {
    const distance = Math.abs(stations[i].s - target);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = i;
    }
  }
  const station = stations[bestIndex];
  const nextIndex = (bestIndex + 1) % stations.length;
  const next = stations[nextIndex];
  const span = Math.max(1e-6, next.s - station.s);
  const t = Math.max(0, Math.min(1, (target - station.s) / span));
  const lat = station.lat + (next.lat - station.lat) * t;
  const lon = station.lon + (next.lon - station.lon) * t;
  return { lat, lon };
}

/**
 * Design-time barrier placements along the centerline. Rendered as point
 * markers whose color follows the barrier type (wall / tire / temporary).
 */
export function buildBarriers(
  stations: ShapeStation[],
  barriers: Barrier[],
  closed: boolean,
): FeatureCollection<Point, BarrierShapeProperties> {
  const features: Feature<Point, BarrierShapeProperties>[] = [];
  for (const barrier of barriers) {
    const position = positionAtDistance(stations, closed, barrier.s);
    if (!position) continue;
    features.push({
      type: "Feature",
      properties: { id: barrier.id, type: barrier.type },
      geometry: { type: "Point", coordinates: [position.lon, position.lat] },
    });
  }
  return { type: "FeatureCollection", features };
}

/**
 * Trackside infrastructure placed around the track. Objects with `s` are
 * positioned along the centerline; objects with absolute `lat`/`lon` (buildings,
 * mix zones) are placed by coordinates.
 */
export function buildTrackside(
  stations: ShapeStation[],
  objects: TracksideObject[],
  closed: boolean,
): FeatureCollection<Point> {
  const features: Feature<Point>[] = [];
  for (const object of objects) {
    const position =
      object.s != null
        ? positionAtDistance(stations, closed, object.s)
        : object.lat != null && object.lon != null
          ? { lat: object.lat, lon: object.lon }
          : null;
    if (!position) continue;
    features.push({
      type: "Feature",
      properties: {
        id: object.id,
        kind: object.kind,
        capacity: object.capacity ?? null,
      },
      geometry: { type: "Point", coordinates: [position.lon, position.lat] },
    });
  }
  return { type: "FeatureCollection", features };
}

export function orderedSectionStations(
  stations: ShapeStation[],
  section: DistanceRange,
  closed: boolean,
): ShapeStation[] {
  if (closed && section.endS < section.startS) {
    return [
      ...stations.filter((st) => st.s >= section.startS),
      ...stations.filter((st) => st.s <= section.endS),
    ];
  }
  return stations.filter(
    (st) => st.s >= section.startS && st.s <= section.endS,
  );
}

export interface KerbShapeProperties {
  id: string;
  type: KerbType;
  side: KerbSide;
  stripe: string;
}

/**
 * Kerb ribbons in real metres: a strip between the track edge and the kerb's
 * outer edge, on the requested side(s). Sections with `endS < startS` wrap
 * through the finish line on closed circuits.
 */
export function buildKerbs(
  stations: ShapeStation[],
  sections: KerbSection[],
  closed: boolean,
): FeatureCollection<Polygon, KerbShapeProperties> {
  const features: Feature<Polygon, KerbShapeProperties>[] = [];
  if (stations.length < 2 || sections.length === 0) {
    return { type: "FeatureCollection", features };
  }

  for (const section of sections) {
    const spec = KERB_SPECS[section.type];
    if (!spec) continue;
    const sides: ("left" | "right")[] =
      section.side === "both" ? ["left", "right"] : [section.side];
    const ordered = orderedSectionStations(stations, section, closed);

    for (const side of sides) {
      const sign = side === "right" ? 1 : -1;
      const inner: [number, number][] = [];
      const outer: [number, number][] = [];
      for (const st of ordered) {
        const half = safeHalfWidth(st);
        const a = offsetLatLon(st.lat, st.lon, st.headingDeg, sign * half);
        const b = offsetLatLon(
          st.lat,
          st.lon,
          st.headingDeg,
          sign * (half + spec.widthM),
        );
        inner.push([a.lon, a.lat]);
        outer.push([b.lon, b.lat]);
      }
      if (inner.length < 2) continue;
      const ring: [number, number][] = [...inner, ...outer.reverse()];
      ring.push(ring[0]);
      features.push({
        type: "Feature",
        properties: {
          id: section.id,
          type: section.type,
          side,
          stripe: spec.stripe,
        },
        geometry: { type: "Polygon", coordinates: [ring] },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

export interface RunoffShapeProperties {
  id: string;
  type: RunOffType;
  side: KerbSide;
}

/**
 * Run-off ribbons real metres wide between the track edge and the outer edge
 * of the run-off zone. Kerbs render above them, matching how real circuits are
 * layered (track -> run-off -> kerb).
 */
export function buildRunoffs(
  stations: ShapeStation[],
  sections: RunOffSection[],
  closed: boolean,
): FeatureCollection<Polygon, RunoffShapeProperties> {
  const features: Feature<Polygon, RunoffShapeProperties>[] = [];
  if (stations.length < 2 || sections.length === 0) {
    return { type: "FeatureCollection", features };
  }

  for (const section of sections) {
    const spec = RUNOFF_SPECS[section.type];
    if (!spec) continue;
    const widthM = section.widthM > 0 ? section.widthM : spec.widthM;
    const sides: ("left" | "right")[] =
      section.side === "both" ? ["left", "right"] : [section.side];
    const ordered = orderedSectionStations(stations, section, closed);

    for (const side of sides) {
      const sign = side === "right" ? 1 : -1;
      const inner: [number, number][] = [];
      const outer: [number, number][] = [];
      for (const st of ordered) {
        const half = safeHalfWidth(st);
        const a = offsetLatLon(st.lat, st.lon, st.headingDeg, sign * half);
        const b = offsetLatLon(
          st.lat,
          st.lon,
          st.headingDeg,
          sign * (half + widthM),
        );
        inner.push([a.lon, a.lat]);
        outer.push([b.lon, b.lat]);
      }
      if (inner.length < 2) continue;
      const ring: [number, number][] = [...inner, ...outer.reverse()];
      ring.push(ring[0]);
      features.push({
        type: "Feature",
        properties: { id: section.id, type: section.type, side },
        geometry: { type: "Polygon", coordinates: [ring] },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

export interface StructureShapeProperties {
  id: string;
  kind: TrackStructureKind;
}

/** Bridge / tunnel ribbons covering the marked part of the track surface. */
export function buildStructures(
  stations: ShapeStation[],
  structures: TrackStructure[],
  closed: boolean,
): FeatureCollection<Polygon, StructureShapeProperties> {
  const features: Feature<Polygon, StructureShapeProperties>[] = [];
  if (stations.length < 2 || structures.length === 0) {
    return { type: "FeatureCollection", features };
  }

  for (const structure of structures) {
    const ordered = orderedSectionStations(stations, structure, closed);
    if (ordered.length < 2) continue;
    const right: [number, number][] = [];
    const left: [number, number][] = [];
    for (const st of ordered) {
      const edges = stationEdges(st);
      right.push(edges.right);
      left.push(edges.left);
    }
    const ring: [number, number][] = [...right, ...left.reverse()];
    ring.push(ring[0]);
    features.push({
      type: "Feature",
      properties: { id: structure.id, kind: structure.kind },
      geometry: { type: "Polygon", coordinates: [ring] },
    });
  }
  return { type: "FeatureCollection", features };
}
