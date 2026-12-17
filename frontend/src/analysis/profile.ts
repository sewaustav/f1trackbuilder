import { bearingDeg, haversineM } from "../geometry/geo";
import { CATMULL_SAMPLES, sampleTrack } from "../geometry/spline";
import {
  surfaceGripFactor,
  type TerrainSample,
  type TrackPoint,
  type TrackSegment,
  type TrackStructure,
} from "../model/types";
import { structureDeltaAt } from "./structures";

const DEG = Math.PI / 180;

export interface ProfileStation {
  /** distance from the start along the centerline, meters */
  s: number;
  lat: number;
  lon: number;
  headingDeg: number;
  /** elevation from DEM only */
  terrain: number;
  /** final elevation after manual corrections */
  ele: number;
  /** grade in percent, positive uphill */
  gradePct: number;
  bankingDeg: number;
  widthM: number;
  /** surface grip multiplier at this station (1 = balanced asphalt) */
  surfaceGripFactor: number;
  /** signed curvature, 1/m; positive = right turn */
  curvature: number;
  radiusM: number;
  controlIndex: number | null;
  /** control-point spline segment this station belongs to */
  segmentIndex: number;
}

export interface TrackProfile {
  stations: ProfileStation[];
  lengthM: number;
  ascentM: number;
  descentM: number;
  minEle: number;
  maxEle: number;
  maxGradePct: number;
  maxBankingDeg: number;
  /** distance at each control point (same order as `points`) */
  controlS: number[];
  controlTerrain: number[];
  controlEle: number[];
}

function emptyProfile(): TrackProfile {
  return {
    stations: [],
    lengthM: 0,
    ascentM: 0,
    descentM: 0,
    minEle: 0,
    maxEle: 0,
    maxGradePct: 0,
    maxBankingDeg: 0,
    controlS: [],
    controlTerrain: [],
    controlEle: [],
  };
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

function normalizeDeg(d: number): number {
  let v = d % 360;
  if (v > 180) v -= 360;
  if (v < -180) v += 360;
  return v;
}

/** Linear interpolation of DEM elevation at distance `s`. */
export function terrainElevationAt(s: number, samples: TerrainSample[]): number {
  if (samples.length === 0) return 0;
  if (samples.length === 1) return samples[0].ele;
  if (s <= samples[0].s) return samples[0].ele;
  const last = samples[samples.length - 1];
  if (s >= last.s) return last.ele;

  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].s <= s) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  if (b.s <= a.s) return a.ele;
  const t = (s - a.s) / (b.s - a.s);
  return a.ele + (b.ele - a.ele) * t;
}

/**
 * Smooth interpolation of a per-control-point value along the track.
 * `distances` must be ascending and start at 0.
 */
export function interpolateControl(
  s: number,
  distances: number[],
  values: number[],
  closed: boolean,
  length: number,
): number {
  const n = distances.length;
  if (n === 0) return 0;
  if (n === 1) return values[0];

  if (closed) {
    let i = 0;
    for (let k = 0; k < n; k++) {
      if (distances[k] <= s) i = k;
      else break;
    }
    const next = (i + 1) % n;
    const s0 = distances[i];
    const s1 = next === 0 ? length : distances[next];
    if (s1 <= s0) return values[next];
    const t = smoothstep(clamp01((s - s0) / (s1 - s0)));
    return values[i] + (values[next] - values[i]) * t;
  }

  if (s <= distances[0]) return values[0];
  if (s >= distances[n - 1]) return values[n - 1];
  let i = n - 2;
  for (let k = 0; k < n - 1; k++) {
    if (distances[k + 1] > s) {
      i = k;
      break;
    }
  }
  const t = smoothstep(clamp01((s - distances[i]) / (distances[i + 1] - distances[i])));
  return values[i] + (values[i + 1] - values[i]) * t;
}

/** Effective elevation of a control point given DEM elevation under it. */
export function effectiveControlElevation(point: TrackPoint, terrainEle: number): number {
  if (point.eleMode === "manual" && point.eleManual !== null) return point.eleManual;
  if (point.eleMode === "relative") return terrainEle + (point.eleManual ?? 0);
  return terrainEle;
}

interface ControlSeries {
  distances: number[];
  values: number[];
}

function segmentMidDistance(
  controlS: number[],
  fromIndex: number,
  toIndex: number,
  length: number,
  closed: boolean,
): number {
  const a = controlS[fromIndex];
  const b =
    closed && toIndex === 0 && fromIndex === controlS.length - 1
      ? controlS[toIndex] + length
      : controlS[toIndex];
  return ((a + b) / 2) % Math.max(1e-6, length);
}

/**
 * Adds virtual control values at segment midpoints. This keeps a segment
 * override local to that segment while the rest of the track still
 * interpolates from the control points.
 */
function withSegmentOverrides(
  points: TrackPoint[],
  controlS: number[],
  baseValues: number[],
  length: number,
  closed: boolean,
  segments: TrackSegment[],
  read: (segment: TrackSegment, midS: number) => number | null | undefined,
): ControlSeries {
  const indexById = new Map(points.map((point, index) => [point.id, index]));
  const entries = controlS.map((s, index) => ({ s, value: baseValues[index] }));

  for (const segment of segments) {
    const fromIndex = indexById.get(segment.fromId);
    const toIndex = indexById.get(segment.toId);
    if (fromIndex === undefined || toIndex === undefined) continue;
    const nextIndex =
      fromIndex + 1 < points.length
        ? fromIndex + 1
        : closed
          ? 0
          : -1;
    if (toIndex !== nextIndex) continue;
    const midS = segmentMidDistance(controlS, fromIndex, toIndex, length, closed);
    const value = read(segment, midS);
    if (value === null || value === undefined || !Number.isFinite(value)) continue;
    entries.push({ s: midS, value });
  }

  entries.sort((a, b) => a.s - b.s);
  return {
    distances: entries.map((entry) => entry.s),
    values: entries.map((entry) => entry.value),
  };
}

/** Effective width of a control point: stored delta from the project default when both are known. */
export function effectivePointWidth(
  point: TrackPoint,
  defaultWidthM?: number,
): number {
  if (point.widthDeltaM != null && defaultWidthM != null) {
    return Math.max(1, Math.min(60, defaultWidthM + point.widthDeltaM));
  }
  return point.widthM;
}

export function buildProfile(
  points: TrackPoint[],
  closed: boolean,
  terrain: TerrainSample[],
  structures: TrackStructure[] = [],
  segments: TrackSegment[] = [],
  defaultWidthM?: number,
): TrackProfile {
  const samples = sampleTrack(points, closed);
  const n = samples.length;
  if (n === 0 || points.length === 0) return emptyProfile();

  const s: number[] = new Array(n);
  s[0] = 0;
  for (let i = 1; i < n; i++) s[i] = s[i - 1] + haversineM(samples[i - 1], samples[i]);
  const length = s[n - 1];
  const count = closed && n > 1 ? n - 1 : n;

  const controlS = points.map((_, i) => s[Math.min(i * CATMULL_SAMPLES, n - 1)]);
  const controlTerrain = controlS.map((d) => terrainElevationAt(d, terrain));
  const controlEle = points.map((p, i) =>
    effectiveControlElevation(p, controlTerrain[i]),
  );
  const corrections = controlEle.map((e, i) => e - controlTerrain[i]);

  const elevationSeries = withSegmentOverrides(
    points,
    controlS,
    corrections,
    length,
    closed,
    segments,
    (segment, midS) =>
      segment.eleOverride === null || segment.eleOverride === undefined
        ? null
        : segment.eleOverride - terrainElevationAt(midS, terrain),
  );
  const bankingSeries = withSegmentOverrides(
    points,
    controlS,
    points.map((p) => p.bankingDeg),
    length,
    closed,
    segments,
    (segment) => segment.bankingOverrideDeg,
  );
  const widthSeries = withSegmentOverrides(
    points,
    controlS,
    points.map((p) => effectivePointWidth(p, defaultWidthM)),
    length,
    closed,
    segments,
    (segment) =>
      segment.widthDeltaM != null && defaultWidthM != null
        ? Math.max(1, defaultWidthM + segment.widthDeltaM)
        : segment.widthM,
  );
  const surfaceSeries = withSegmentOverrides(
    points,
    controlS,
    points.map((p) => surfaceGripFactor(p.surface)),
    length,
    closed,
    segments,
    (segment) =>
      segment.surface ? surfaceGripFactor(segment.surface) : undefined,
  );

  const controlAt = new Map<number, number>();
  points.forEach((_, i) => {
    const sampleIndex = Math.min(i * CATMULL_SAMPLES, n - 1);
    if (!controlAt.has(sampleIndex)) controlAt.set(sampleIndex, i);
  });

  const stationEle: number[] = new Array(n);
  const stationTerrain: number[] = new Array(n);
  const stationBanking: number[] = new Array(n);
  const stationWidth: number[] = new Array(n);
  const stationSurfaceGrip: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const base = terrainElevationAt(s[i], terrain);
    stationTerrain[i] = base;
    stationEle[i] =
      base +
      interpolateControl(
        s[i],
        elevationSeries.distances,
        elevationSeries.values,
        closed,
        length,
      ) +
      structureDeltaAt(s[i], structures, length, closed);
    stationBanking[i] = interpolateControl(
      s[i],
      bankingSeries.distances,
      bankingSeries.values,
      closed,
      length,
    );
    stationWidth[i] = interpolateControl(
      s[i],
      widthSeries.distances,
      widthSeries.values,
      closed,
      length,
    );
    stationSurfaceGrip[i] = interpolateControl(
      s[i],
      surfaceSeries.distances,
      surfaceSeries.values,
      closed,
      length,
    );
  }

  const edgeDistance = (from: number, to: number): number => {
    if (to > from) return s[to] - s[from];
    if (closed) return length - s[from] + s[to];
    return 0;
  };

  const stations: ProfileStation[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const u = count > 0 ? i % count : 0;
    let prev = (u - 1 + count) % count;
    let next = (u + 1) % count;
    let endpoint = false;
    if (!closed) {
      if (u === 0) {
        prev = 0;
        next = Math.min(1, count - 1);
        endpoint = true;
      } else if (u === count - 1) {
        prev = Math.max(0, count - 2);
        next = count - 1;
        endpoint = true;
      }
    }

    let curvature = 0;
    let gradePct = 0;
    let headingDeg = 0;

    if (count > 1) {
      if (!closed && endpoint) {
        headingDeg = bearingDeg(samples[prev], samples[next]);
        if (samples[prev] !== samples[next]) {
          const ds = haversineM(samples[prev], samples[next]);
          if (ds > 0.01) {
            gradePct = ((stationEle[next] - stationEle[prev]) / ds) * 100;
          }
        }
      } else {
        headingDeg = bearingDeg(samples[u], samples[next]);
        const span = edgeDistance(prev, next);
        if (span > 0.01) {
          const hPrev = bearingDeg(samples[prev], samples[u]);
          const hNext = bearingDeg(samples[u], samples[next]);
          const dTheta = normalizeDeg(hNext - hPrev) * DEG;
          // The chord directions are tangents at the span midpoints, so the
          // turn happens over half of prev→next. Using the whole span would
          // halve curvature and double every corner radius.
          const arc =
            (haversineM(samples[prev], samples[u]) +
              haversineM(samples[u], samples[next])) *
            0.5;
          curvature = arc > 0.01 ? dTheta / arc : 0;
          gradePct = ((stationEle[next] - stationEle[prev]) / span) * 100;
        }
      }
    }

    const radiusM = Math.abs(curvature) < 1e-7 ? 1e7 : 1 / Math.abs(curvature);
    stations[i] = {
      s: s[i],
      lat: samples[i].lat,
      lon: samples[i].lon,
      headingDeg,
      terrain: stationTerrain[i],
      ele: stationEle[i],
      gradePct,
      bankingDeg: stationBanking[i],
      widthM: stationWidth[i],
      surfaceGripFactor: stationSurfaceGrip[i],
      curvature,
      radiusM: Math.min(radiusM, 1e7),
      controlIndex: controlAt.get(i) ?? null,
      segmentIndex: samples[i].segment,
    };
  }

  let ascentM = 0;
  let descentM = 0;
  let minEle = Infinity;
  let maxEle = -Infinity;
  let maxGradePct = 0;
  let maxBankingDeg = 0;
  for (let i = 0; i < n; i++) {
    const delta = stationEle[i] - (i === 0 ? stationEle[0] : stationEle[i - 1]);
    if (i > 0) {
      if (delta > 0) ascentM += delta;
      else descentM -= delta;
    }
    minEle = Math.min(minEle, stationEle[i]);
    maxEle = Math.max(maxEle, stationEle[i]);
    maxGradePct = Math.max(maxGradePct, Math.abs(stations[i].gradePct));
    maxBankingDeg = Math.max(maxBankingDeg, Math.abs(stations[i].bankingDeg));
  }

  return {
    stations,
    lengthM: length,
    ascentM,
    descentM,
    minEle: Number.isFinite(minEle) ? minEle : 0,
    maxEle: Number.isFinite(maxEle) ? maxEle : 0,
    maxGradePct,
    maxBankingDeg,
    controlS,
    controlTerrain,
    controlEle,
  };
}
