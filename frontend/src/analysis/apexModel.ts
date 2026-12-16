import { haversineM } from "../geometry/geo";
import {
  DEFAULT_CAR,
  type CarParams,
  type StraightSection,
} from "../model/types";
import type { TrackProfile } from "./profile";
import type { SideLimits } from "./kerbs";
import {
  UPHILL_GRADE_FACTOR,
  bankingForTurn,
  brakeDecel,
  buildStationCars,
  cornerSpeed,
  driveAccel,
  lapDistanceS,
  lateralGripAtSpeed,
  tractionCircleFactor,
  type Corner,
} from "./analyze";

/**
 * Hybrid apex model (experiment, variant C): the current solver stays the
 * main model; this module adds a second, apex-anchored speed calculation
 * for comparison. User control points still define the silhouette and the
 * per-point parameters (width, banking, surface, elevation via terrain);
 * the apex model only re-derives corner targets from the detected corners
 * and the corridor at each apex, then runs the same forward/backward
 * passes with the usual car physics. The two speed profiles are plotted
 * together so discrepancies highlight where the main solver's windowed
 * curvature measurement (families F1/F3) disagrees with apex targets.
 */

const G = 9.81;

export type ApexMode =
  | "flatout"
  | "partial"
  | "lift"
  | "light-brake"
  | "full-brake";

export interface ApexCornerInfo {
  /** station index of the apex (absolute profile indexing) */
  index: number;
  /** absolute profile distance of the apex, m */
  apexS: number;
  /** distance from the start line, m */
  lapApexS: number;
  direction: "left" | "right";
  /** centerline radius at the apex, m */
  centerRadiusM: number;
  /** achievable line radius estimate through the corridor, m */
  effectiveRadiusM: number;
  /** apex-model target speed at the apex, km/h */
  targetKph: number;
  /** main-solver speed at the apex station, km/h */
  solverKph: number;
  /** apex-model speed at the apex minus main-solver speed, km/h */
  deltaKph: number;
  /** driver mode of the apex model at the apex station */
  mode?: ApexMode;
}

/**
 * Geometric maximum line radius through a constant-radius arc of
 * `centerR` with corridor limits `insideLimit`/`outsideLimit` on either
 * side and total turn `totalTurnDeg` (diagnostics §5): the line can run
 * wide–inside–wide, so the effective radius exceeds the center radius —
 * by a lot on short kinks, tending to the outer radius on 180° arcs.
 */
export function effectiveCornerRadius(
  centerR: number,
  insideLimit: number,
  outsideLimit: number,
  totalTurnDeg: number,
): number {
  const ri = Math.max(4, centerR - insideLimit);
  const ro = centerR + outsideLimit;
  const halfRad = (Math.abs(totalTurnDeg) * Math.PI) / 360;
  const denom = 1 - Math.cos(halfRad);
  if (denom < 1e-6) return ro;
  return Math.min(5000, ri + (ro - ri) / denom);
}

/** Driver pedal mode classification from the derived pedal positions. */
export function classifyApexMode(throttle: number, brake: number): ApexMode {
  if (brake >= 0.5) return "full-brake";
  if (brake > 0.02) return "light-brake";
  if (throttle >= 0.98) return "flatout";
  if (throttle > 0.02) return "partial";
  return "lift";
}

function num(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) ? (value as number) : fallback;
}

export interface ApexModelArgs {
  profile: TrackProfile;
  lineCurvature: number[];
  limits: SideLimits;
  car: CarParams;
  closed: boolean;
  straightSections: StraightSection[];
  corners: Corner[];
  /** main-solver speeds per absolute station, km/h (for delta reporting) */
  solverSpeedKph: number[];
  /** absolute profile distance of the lap origin (start line) */
  originS: number;
}

/**
 * Apex-anchored speed profile (m/s per station, `count` entries): the car
 * is unlimited except at detected apexes, where the effective-radius
 * target applies; the usual forward/backward passes with the friction
 * circle then shape braking/acceleration zones around those targets.
 */
export function computeApexSpeeds(args: ApexModelArgs): {
  speeds: number[];
  corners: ApexCornerInfo[];
} {
  const { profile, lineCurvature, limits, car, closed, straightSections } =
    args;
  const stations = profile.stations;
  const n = stations.length;
  const count = closed && n > 1 ? n - 1 : n;
  if (count === 0) return { speeds: [], corners: [] };

  const lengthM = profile.lengthM;
  const vmax = Math.max(5, num(car.vmaxKph, DEFAULT_CAR.vmaxKph) / 3.6);
  const cars = buildStationCars(
    stations,
    lineCurvature,
    car,
    closed,
    straightSections,
  );

  const nearestIndex = (sTarget: number): number => {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < count; i++) {
      let d = Math.abs(stations[i].s - sTarget);
      if (closed && lengthM > 0) d = Math.min(d, lengthM - d);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  };

  const totalTurnDeg = (fromIdx: number, toIdx: number): number => {
    let sum = 0;
    let i = fromIdx;
    for (let guard = 0; guard < count; guard++) {
      const next = closed ? (i + 1) % count : Math.min(count - 1, i + 1);
      let d =
        stations[next].headingDeg - stations[i].headingDeg;
      d = ((d + 540) % 360) - 180;
      sum += d;
      i = next;
      if (i === toIdx) break;
    }
    return sum;
  };

  const dsEdge = new Array<number>(count).fill(0);
  for (let i = 0; i < count; i++) {
    if (i < count - 1) dsEdge[i] = haversineM(stations[i], stations[i + 1]);
    else if (closed) dsEdge[i] = haversineM(stations[i], stations[0]);
  }

  const gripFactorAt = (index: number, speed: number): number => {
    const station = stations[index];
    const limit = lateralGripAtSpeed(
      speed,
      cars[index],
      bankingForTurn(station.bankingDeg, lineCurvature[index] ?? 0),
      station.gradePct,
      station.surfaceGripFactor,
    );
    return tractionCircleFactor(
      speed * speed * Math.abs(lineCurvature[index] ?? 0),
      limit,
    );
  };

  const v = new Array<number>(count).fill(vmax);
  const infos: ApexCornerInfo[] = [];

  for (const corner of args.corners) {
    const apexIdx = nearestIndex(corner.apexS);
    const station = stations[apexIdx];
    const centerR = station.radiusM;
    if (!Number.isFinite(centerR) || centerR >= 9000) continue;
    const safeHalf = Math.min(station.widthM * 0.5, centerR * 0.85);
    const base = Math.max(0, safeHalf - 1.6);
    const rightLimit = Math.max(0.25, base + (limits.right[apexIdx] ?? 0));
    const leftLimit = Math.max(0.25, base + (limits.left[apexIdx] ?? 0));
    const inside =
      corner.direction === "right" ? rightLimit : leftLimit;
    const outside =
      corner.direction === "right" ? leftLimit : rightLimit;
    const turn = totalTurnDeg(
      nearestIndex(corner.startS),
      nearestIndex(corner.endS),
    );
    const effR = effectiveCornerRadius(centerR, inside, outside, turn);
    const signedKappa =
      (corner.direction === "right" ? 1 : -1) / Math.max(4, effR);
    const target = cornerSpeed(
      signedKappa,
      station.bankingDeg,
      cars[apexIdx],
      station.gradePct,
      station.surfaceGripFactor,
    );
    v[apexIdx] = Math.min(v[apexIdx], target);
    infos.push({
      index: apexIdx,
      apexS: station.s,
      lapApexS: lapDistanceS(station.s, args.originS, lengthM),
      direction: corner.direction,
      centerRadiusM: centerR,
      effectiveRadiusM: effR,
      targetKph: target * 3.6,
      solverKph: args.solverSpeedKph[apexIdx] ?? 0,
      deltaKph: 0,
    });
  }

  const passes = closed ? 6 : 1;
  for (let pass = 0; pass < passes; pass++) {
    for (let step = 0; step < count; step++) {
      if (!closed && step === 0) continue;
      const i = step;
      const prev = (i - 1 + count) % count;
      const ds = dsEdge[prev];
      if (ds <= 0) continue;
      const grade = (stations[i].ele - stations[prev].ele) / ds;
      let candidate = v[prev];
      for (let k = 0; k < 3; k++) {
        const avg = (v[prev] + candidate) * 0.5;
        const net =
          driveAccel(avg, cars[i], gripFactorAt(i, avg)) -
          G * grade * (grade > 0 ? UPHILL_GRADE_FACTOR : 1);
        candidate = Math.sqrt(Math.max(0, v[prev] * v[prev] + 2 * net * ds));
      }
      v[i] = Math.min(v[i], candidate, vmax);
    }
    for (let step = count - 1; step >= 0; step--) {
      if (!closed && step === count - 1) continue;
      const i = step;
      const next = (i + 1) % count;
      const ds = dsEdge[i];
      if (ds <= 0) continue;
      const grade = (stations[next].ele - stations[i].ele) / ds;
      let candidate = v[next];
      for (let k = 0; k < 3; k++) {
        const avg = (v[next] + candidate) * 0.5;
        const brake = Math.max(
          0,
          brakeDecel(avg, cars[i], gripFactorAt(i, avg)) +
            G * grade * (grade > 0 ? UPHILL_GRADE_FACTOR : 1),
        );
        candidate = Math.sqrt(v[next] * v[next] + 2 * brake * ds);
      }
      v[i] = Math.min(v[i], candidate, vmax);
    }
  }

  for (const info of infos) {
    info.deltaKph = (v[info.index] ?? 0) * 3.6 - info.solverKph;
  }

  return { speeds: v, corners: infos };
}
