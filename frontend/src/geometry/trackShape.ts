import type {
  Feature,
  FeatureCollection,
  LineString,
  Point,
  Polygon,
} from "geojson";

import { CATMULL_SAMPLES } from "./spline";
import {
  KERB_SPECS,
  MIN_BARRIER_POINTS,
  MIN_TRACKSIDE_POINTS,
  RUNOFF_SPECS,
  tracksideHasCapacity,
  tracksideKindSpec,
  type Barrier,
  type BarrierType,
  type CornerMarker,
  type KerbSection,
  type KerbSide,
  type KerbType,
  type LatLon,
  type RunOffSection,
  type RunOffType,
  type StraightSection,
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
  /** control-point spline segment this station belongs to */
  segmentIndex?: number;
}

export interface TrackSegmentProperties {
  grade: number;
  banking: number;
  s: number;
  /** index/id of the control points bounding this piece of track */
  fromIndex: number;
  toIndex: number;
  fromId: string;
  toId: string;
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

interface StationFrame {
  headingDeg: number;
  scale: number;
  half: number;
}

/**
 * Miter (bisector) frame at a station: the edge direction bisects the
 * incoming/outgoing segments, so ribbon edges follow smooth offset
 * curves through sharp corners instead of fanning into spikes at every
 * station joint. The miter length compensates the turn angle (clamped)
 * so the perpendicular half-width stays `half`.
 */
function miteredFrame(
  stations: ShapeStation[],
  index: number,
  closed: boolean,
): StationFrame {
  const station = stations[index];
  const half = safeHalfWidth(station);
  const count = stationCount(stations.length, closed);
  const fallback: StationFrame = {
    headingDeg: station.headingDeg,
    scale: 1,
    half,
  };
  if (count < 2) return fallback;
  const prev = stations[index > 0 ? index - 1 : closed ? count - 1 : index];
  const next =
    stations[index < count - 1 ? index + 1 : closed ? 0 : index];
  const kx = M_PER_DEG_LON_EQ * Math.cos(station.lat * DEG);
  const unit = (ax: number, ay: number, bx: number, by: number) => {
    const dx = (bx - ax) * kx;
    const dy = (by - ay) * M_PER_DEG_LAT;
    const len = Math.hypot(dx, dy);
    return len > 1e-9 ? [dx / len, dy / len] : null;
  };
  const v1 = unit(prev.lon, prev.lat, station.lon, station.lat);
  const v2 = unit(station.lon, station.lat, next.lon, next.lat);
  if (!v1 || !v2) return fallback;
  let bx = v1[0] + v2[0];
  let by = v1[1] + v2[1];
  const bl = Math.hypot(bx, by);
  if (bl < 1e-9) return fallback;
  bx /= bl;
  by /= bl;
  const dot = Math.max(-1, Math.min(1, v1[0] * v2[0] + v1[1] * v2[1]));
  const cosHalf = Math.sqrt(Math.max(0, (1 + dot) / 2));
  const scale = Math.max(
    1,
    Math.min(1.8, cosHalf > 1e-6 ? 1 / cosHalf : 1.8),
  );
  return {
    headingDeg: (Math.atan2(bx, by) * 180) / Math.PI,
    scale,
    half,
  };
}

function miteredEdges(
  stations: ShapeStation[],
  index: number,
  closed: boolean,
): { left: [number, number]; right: [number, number] } {
  const station = stations[index];
  const frame = miteredFrame(stations, index, closed);
  const right = offsetLatLon(
    station.lat,
    station.lon,
    frame.headingDeg,
    frame.half * frame.scale,
  );
  const left = offsetLatLon(
    station.lat,
    station.lon,
    frame.headingDeg,
    -frame.half * frame.scale,
  );
  return {
    left: [left.lon, left.lat],
    right: [right.lon, right.lat],
  };
}

/** Station indices inside a distance range, in travel order (wrap-aware). */
function orderedSectionIndices(
  stations: ShapeStation[],
  section: DistanceRange,
  closed: boolean,
): number[] {
  const indices: number[] = [];
  stations.forEach((st, i) => {
    const inside =
      closed && section.endS < section.startS
        ? st.s >= section.startS || st.s <= section.endS
        : st.s >= section.startS && st.s <= section.endS;
    if (inside) indices.push(i);
  });
  if (closed && section.endS < section.startS) {
    indices.sort((a, b) => {
      const ka = stations[a].s >= section.startS ? 0 : 1;
      const kb = stations[b].s >= section.startS ? 0 : 1;
      return ka - kb || stations[a].s - stations[b].s;
    });
  }
  return indices;
}

function approxDistM(a: ShapeStation, b: ShapeStation): number {
  const kx = M_PER_DEG_LON_EQ * Math.cos(a.lat * DEG);
  return Math.hypot((b.lon - a.lon) * kx, (b.lat - a.lat) * M_PER_DEG_LAT);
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
    const edges = miteredEdges(stations, i, closed);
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
  closed: boolean,
  controlIds: string[] = [],
): FeatureCollection<Polygon, TrackSegmentProperties> {
  const n = stations.length;
  const features: Feature<Polygon, TrackSegmentProperties>[] = [];
  if (n < 2) return { type: "FeatureCollection", features };

  // Consecutive stations cover the whole ribbon; for closed tracks the last
  // station duplicates the first one, so no modulo wrap is needed.
  for (let i = 0; i < n - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    const ea = miteredEdges(stations, i, closed);
    const eb = miteredEdges(stations, i + 1, closed);
    // Shrink sharp-turn quads along-track so adjacent quads do not fold
    // over each other on the inside of tight corners (visible seams).
    const turnRad =
      Math.abs((((b.headingDeg - a.headingDeg + 540) % 360) - 180) * DEG);
    const shrink = Math.min(0.35, turnRad * 1.2);
    const eaR: [number, number] = [
      ea.right[0] + (eb.right[0] - ea.right[0]) * shrink * 0.5,
      ea.right[1] + (eb.right[1] - ea.right[1]) * shrink * 0.5,
    ];
    const ebR: [number, number] = [
      eb.right[0] + (ea.right[0] - eb.right[0]) * shrink * 0.5,
      eb.right[1] + (ea.right[1] - eb.right[1]) * shrink * 0.5,
    ];
    const eaL: [number, number] = [
      ea.left[0] + (eb.left[0] - ea.left[0]) * shrink * 0.5,
      ea.left[1] + (eb.left[1] - ea.left[1]) * shrink * 0.5,
    ];
    const ebL: [number, number] = [
      eb.left[0] + (ea.left[0] - eb.left[0]) * shrink * 0.5,
      eb.left[1] + (ea.left[1] - eb.left[1]) * shrink * 0.5,
    ];
    const fromIndex =
      a.segmentIndex ?? Math.min(Math.floor(i / CATMULL_SAMPLES), controlIds.length - 1);
    const controlCount = controlIds.length;
    const toIndex = controlCount
      ? closed
        ? (fromIndex + 1) % controlCount
        : Math.min(fromIndex + 1, controlCount - 1)
      : -1;
    features.push({
      type: "Feature",
      properties: {
        grade: (a.gradePct + b.gradePct) * 0.5,
        banking: (a.bankingDeg + b.bankingDeg) * 0.5,
        s: (a.s + b.s) * 0.5,
        fromIndex,
        toIndex,
        fromId: controlIds[fromIndex] ?? "",
        toId: controlIds[toIndex] ?? "",
      },
      geometry: {
        type: "Polygon",
        coordinates: [[eaR, ebR, ebL, eaL, eaR]],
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

export interface BarrierShapeProperties {
  id: string;
  type: BarrierType;
}

export interface TracksideShapeProperties {
  id: string;
  kind: TracksideObject["kind"];
  capacity: number | null;
  label: string;
}

/**
 * Barrier lines placed anywhere on the map. Barriers are independent of the
 * track, so they are rendered as polylines with at least two placement points
 * whose colour follows the barrier type (tires / concrete wall / Tecpro).
 */
export function buildBarriers(
  barriers: Barrier[],
): FeatureCollection<LineString, BarrierShapeProperties> {
  const features: Feature<LineString, BarrierShapeProperties>[] = [];
  for (const barrier of barriers) {
    const coordinates = barrierPoints(barrier.points);
    if (coordinates.length < MIN_BARRIER_POINTS) continue;
    features.push({
      type: "Feature",
      properties: { id: barrier.id, type: barrier.type },
      geometry: { type: "LineString", coordinates },
    });
  }
  return { type: "FeatureCollection", features };
}

function barrierPoints(points: LatLon[] | undefined): [number, number][] {
  const coordinates: [number, number][] = [];
  for (const point of points ?? []) {
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon)) continue;
    coordinates.push([point.lon, point.lat]);
  }
  return coordinates;
}

/**
 * Trackside infrastructure placed anywhere on the map as a closed polygon.
 * Stands, general-admission zones and all building kinds use at least three
 * outline vertices; the ring is closed automatically for rendering.
 */
export function buildTrackside(
  objects: TracksideObject[],
): FeatureCollection<Polygon, TracksideShapeProperties> {
  const features: Feature<Polygon, TracksideShapeProperties>[] = [];
  for (const object of objects) {
    const coordinates = tracksideRing(object.points);
    if (coordinates.length < MIN_TRACKSIDE_POINTS) continue;
    features.push({
      type: "Feature",
      properties: {
        id: object.id,
        kind: object.kind,
        capacity: tracksideHasCapacity(object.kind)
          ? (object.capacity ?? null)
          : null,
        label: tracksideKindSpec(object.kind).label,
      },
      geometry: { type: "Polygon", coordinates: [coordinates] },
    });
  }
  return { type: "FeatureCollection", features };
}

export interface CornerMarkerShapeProperties {
  id: string;
  number: string;
  name: string | null;
  label: string;
}

/** Manual corner markers as labelled points for the map. */
export function buildCornerMarkers(
  corners: CornerMarker[],
): FeatureCollection<Point, CornerMarkerShapeProperties> {
  const features: Feature<Point, CornerMarkerShapeProperties>[] = [];
  for (const corner of corners) {
    if (!Number.isFinite(corner.lat) || !Number.isFinite(corner.lon)) continue;
    const number = corner.number.trim();
    if (!number) continue;
    const name = corner.name?.trim() ?? "";
    features.push({
      type: "Feature",
      properties: {
        id: corner.id,
        number,
        name: name || null,
        label: name ? `T${number} · ${name}` : `T${number}`,
      },
      geometry: {
        type: "Point",
        coordinates: [corner.lon, corner.lat],
      },
    });
  }
  return { type: "FeatureCollection", features };
}

function tracksideRing(points: LatLon[] | undefined): [number, number][] {  const ring: [number, number][] = [];
  for (const point of points ?? []) {
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon)) continue;
    ring.push([point.lon, point.lat]);
  }
  if (ring.length < MIN_TRACKSIDE_POINTS) return [];
  ring.push(ring[0]);
  return ring;
}

/**
 * Stations inside a distance range, kept in travel order. A range with
 * `endS < startS` wraps through the finish line on closed circuits.
 */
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
    const orderedIdx = orderedSectionIndices(stations, section, closed);
    const cumDist: number[] = [];
    let acc = 0;
    orderedIdx.forEach((idx, k) => {
      if (k > 0) acc += approxDistM(stations[orderedIdx[k - 1]], stations[idx]);
      cumDist.push(acc);
    });
    const totalDist = acc;

    for (const side of sides) {
      const sign = side === "right" ? 1 : -1;
      const inner: [number, number][] = [];
      const outer: [number, number][] = [];
      orderedIdx.forEach((idx, k) => {
        const st = stations[idx];
        const frame = miteredFrame(stations, idx, closed);
        const taper = Math.max(
          0,
          Math.min(1, Math.min(cumDist[k], totalDist - cumDist[k]) / 16),
        );
        const a = offsetLatLon(
          st.lat,
          st.lon,
          frame.headingDeg,
          sign * frame.half * frame.scale,
        );
        const b = offsetLatLon(
          st.lat,
          st.lon,
          frame.headingDeg,
          sign * (frame.half + spec.widthM * taper) * frame.scale,
        );
        inner.push([a.lon, a.lat]);
        outer.push([b.lon, b.lat]);
      });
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

export interface StraightShapeProperties {
  id: string;
  startS: number;
  endS: number;
}

/** SM straight sections as centerline bands (split at the finish wrap). */
export function buildStraightSections(
  stations: ShapeStation[],
  sections: StraightSection[],
  closed: boolean,
): FeatureCollection<LineString, StraightShapeProperties> {
  const features: Feature<LineString, StraightShapeProperties>[] = [];
  if (stations.length < 2 || sections.length === 0) {
    return { type: "FeatureCollection", features };
  }
  for (const section of sections) {
    const ordered = orderedSectionStations(stations, section, closed);
    if (ordered.length < 2) continue;
    let run: [number, number][] = [];
    const flush = () => {
      if (run.length >= 2) {
        features.push({
          type: "Feature",
          properties: {
            id: section.id,
            startS: section.startS,
            endS: section.endS,
          },
          geometry: { type: "LineString", coordinates: [...run] },
        });
      }
      run = [];
    };
    let prevS = Number.NaN;
    for (const st of ordered) {
      // A backward s jump marks the finish-line wrap: start a new run.
      if (run.length > 0 && st.s < prevS) flush();
      run.push([st.lon, st.lat]);
      prevS = st.s;
    }
    flush();
  }
  return { type: "FeatureCollection", features };
}

export interface RunoffShapeProperties {
  id: string;
  type: RunOffType;
  side: "left" | "right";
  widthM: number;
}

/**
 * Run-off ribbons real metres wide between the track edge and the outer edge
 * of the run-off zone. Kerbs render above them, matching how real circuits are
 * layered (track -> run-off -> kerb). Each side of a section has its own
 * surface type and width.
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
    const orderedIdx = orderedSectionIndices(stations, section, closed);
    const cumDist: number[] = [];
    let acc = 0;
    orderedIdx.forEach((idx, k) => {
      if (k > 0) acc += approxDistM(stations[orderedIdx[k - 1]], stations[idx]);
      cumDist.push(acc);
    });
    const totalDist = acc;
    const sides: { side: "left" | "right" }[] = [
      { side: "left" },
      { side: "right" },
    ];

    for (const { side } of sides) {
      const runoff = section[side];
      if (!runoff) continue;
      const spec = RUNOFF_SPECS[runoff.type];
      if (!spec) continue;
      const widthM = runoff.widthM > 0 ? runoff.widthM : spec.widthM;
      const sign = side === "right" ? 1 : -1;
      const inner: [number, number][] = [];
      const outer: [number, number][] = [];
      orderedIdx.forEach((idx, k) => {
        const st = stations[idx];
        const frame = miteredFrame(stations, idx, closed);
        const taper = Math.max(
          0,
          Math.min(1, Math.min(cumDist[k], totalDist - cumDist[k]) / 16),
        );
        const a = offsetLatLon(
          st.lat,
          st.lon,
          frame.headingDeg,
          sign * frame.half * frame.scale,
        );
        const b = offsetLatLon(
          st.lat,
          st.lon,
          frame.headingDeg,
          sign * (frame.half + widthM * taper) * frame.scale,
        );
        inner.push([a.lon, a.lat]);
        outer.push([b.lon, b.lat]);
      });
      if (inner.length < 2) continue;
      const ring: [number, number][] = [...inner, ...outer.reverse()];
      ring.push(ring[0]);
      features.push({
        type: "Feature",
        properties: { id: section.id, type: runoff.type, side, widthM },
        geometry: { type: "Polygon", coordinates: [ring] },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

export interface StructureShapeProperties {
  id: string;
  kind: TrackStructureKind;
  clearanceM: number;
  label: string;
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
    const orderedIdx = orderedSectionIndices(stations, structure, closed);
    if (orderedIdx.length < 2) continue;
    const right: [number, number][] = [];
    const left: [number, number][] = [];
    for (const idx of orderedIdx) {
      const edges = miteredEdges(stations, idx, closed);
      right.push(edges.right);
      left.push(edges.left);
    }
    const ring: [number, number][] = [...right, ...left.reverse()];
    ring.push(ring[0]);
    const clearanceM = Number.isFinite(structure.clearanceM)
      ? Math.max(0, structure.clearanceM)
      : 0;
    features.push({
      type: "Feature",
      properties: {
        id: structure.id,
        kind: structure.kind,
        clearanceM,
        label: `${structure.kind === "bridge" ? "Мост" : "Тоннель"} · ${Math.round(clearanceM)} м`,
      },
      geometry: { type: "Polygon", coordinates: [ring] },
    });
  }
  return { type: "FeatureCollection", features };
}
