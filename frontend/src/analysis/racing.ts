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

import { bearingDeg, haversineM } from "../geometry/geo";
import {
  DEFAULT_LINE_SETTINGS,
  type LatLon,
  type RacingLineSettings,
} from "../model/types";
import type { ProfileStation } from "./profile";
import type { SideLimits } from "./kerbs";

const DEG = Math.PI / 180;
const M_PER_DEG_LAT = 110540;
const M_PER_DEG_LON_EQ = 111320;

export interface RacingPoint extends LatLon {
  offsetM: number;
}

export interface RacingLine {
  points: RacingPoint[];
  curvature: number[];
  offsets: number[];
  /** Sum of squared curvature along the lap, smaller is smoother. */
  cost: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Smooths signed curvature with a small moving window, preserving the sign. */
function smoothCurvature(
  values: number[],
  count: number,
  closed: boolean,
  radius: number,
): number[] {
  const out = new Array<number>(count).fill(0);
  if (count === 0) return out;
  for (let i = 0; i < count; i++) {
    let sum = 0;
    let weight = 0;
    for (let k = -radius; k <= radius; k++) {
      const index = closed
        ? (i + k + count) % count
        : clamp(i + k, 0, count - 1);
      const w = radius + 1 - Math.abs(k);
      sum += values[index] * w;
      weight += w;
    }
    out[i] = weight > 0 ? sum / weight : values[i];
  }
  return out;
}

/**
 * Approximate minimum-curvature line. Offsets are optimized directly in a local
 * metric frame with annealed coordinate descent, so the objective is the
 * curvature of the resulting line rather than a heuristic offset target.
 * Kerbs and run-off zones widen (or narrow) the usable envelope per side.
 * Deterministic for a given seed + settings.
 */
export function computeRacingOffsets(
  stations: ProfileStation[],
  closed: boolean,
  limits?: SideLimits,
  settings: RacingLineSettings = DEFAULT_LINE_SETTINGS,
): number[] {
  const n = stations.length;
  if (n === 0) return [];
  const count = closed && n > 1 ? n - 1 : n;
  if (count < 2) return new Array<number>(n).fill(0);

  // Local equirectangular frame (meters, x=east, y=north) for fast curvature.
  const lat0 = stations[0].lat;
  const lon0 = stations[0].lon;
  const lonScale = M_PER_DEG_LON_EQ * Math.cos(lat0 * DEG);
  const mx = new Float64Array(n);
  const my = new Float64Array(n);
  const cosH = new Float64Array(n);
  const sinH = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    mx[i] = (stations[i].lon - lon0) * lonScale;
    my[i] = (stations[i].lat - lat0) * M_PER_DEG_LAT;
    const rad = stations[i].headingDeg * DEG;
    cosH[i] = Math.cos(rad);
    sinH[i] = Math.sin(rad);
  }

  const minOffset = new Float64Array(n);
  const maxOffset = new Float64Array(n);
  const target = new Float64Array(n);

  const length = count > 1 ? stations[count - 1].s - stations[0].s : 0;
  const dsAvg = length > 0 ? length / (count - 1) : 4;
  const mode = settings.mode ?? "curvature";
  const curvature = stations.map((st) => st.curvature);
  const smoothed = smoothCurvature(curvature, count, closed, 2);
  const lookahead =
    mode === "late-apex"
      ? Math.max(1, Math.round(22 / Math.max(0.5, dsAvg)))
      : 0;

  const seed = settings.seed ?? 0;

  for (let i = 0; i < n; i++) {
    const u = i % count;
    const st = stations[i];
    const safeHalf =
      Number.isFinite(st.radiusM) && st.radiusM > 0
        ? Math.min(st.widthM * 0.5, st.radiusM * 0.85)
        : st.widthM * 0.5;
    // Keep the car body inside the surface plus any kerb / run-off allowance.
    const base = Math.max(0, safeHalf - 1.6);
    const rightLimit = Math.max(0.25, base + (limits?.right[u] ?? 0));
    const leftLimit = Math.max(0.25, base + (limits?.left[u] ?? 0));
    minOffset[i] = -leftLimit;
    maxOffset[i] = rightLimit;

    const c = smoothed[(u + lookahead) % count];
    const strength =
      mode === "shortest"
        ? Math.abs(c) > 4e-4
          ? 1
          : 0
        : Math.min(1, Math.abs(c) * 90);
    const side = c >= 0 ? rightLimit : leftLimit;
    let desired = Math.sign(c) * side * strength;
    if (seed !== 0) {
      // A low-frequency deterministic wave (≈70 m) lets the recalculate button
      // explore another starting basin without introducing sample-rate zig-zags.
      desired += 0.15 * Math.sin((st.s / 70 + seed * 1.618) * Math.PI * 2);
    }
    target[i] = clamp(desired, minOffset[i], maxOffset[i]);
  }

  const offsets = new Float64Array(n);
  for (let i = 0; i < n; i++) offsets[i] = target[i];

  const pointX = (index: number, offset: number) =>
    mx[index] + cosH[index] * offset;
  const pointY = (index: number, offset: number) =>
    my[index] - sinH[index] * offset;

  const localCost = (
    prev: number,
    u: number,
    next: number,
    candidate: number,
  ): number => {
    const ax = pointX(prev, offsets[prev]);
    const ay = pointY(prev, offsets[prev]);
    const bx = pointX(u, candidate);
    const by = pointY(u, candidate);
    const cx = pointX(next, offsets[next]);
    const cy = pointY(next, offsets[next]);

    const abx = bx - ax;
    const aby = by - ay;
    const bcx = cx - bx;
    const bcy = cy - by;
    const cax = ax - cx;
    const cay = ay - cy;
    const cross = abx * bcy - aby * bcx;
    const ab = Math.hypot(abx, aby);
    const bc = Math.hypot(bcx, bcy);
    const ca = Math.hypot(cax, cay);
    const denominator = ab * bc * ca;
    const curvature = denominator > 1e-9 ? (2 * cross) / denominator : 0;

    // Smoothness plus a weak pull toward the desired target keeps the solver
    // stable when several offsets have nearly equal curvature.
    const neighbor = (offsets[prev] + offsets[next]) * 0.5;
    const smoothPenalty = 0.0025 * (candidate - neighbor) ** 2;
    const targetPenalty = 0.00001 * (candidate - target[u]) ** 2;
    return curvature * curvature + smoothPenalty + targetPenalty;
  };

  const iterations = clamp(settings.iterations ?? 64, 8, 200);
  for (let iter = 0; iter < iterations; iter++) {
    const progress = iterations > 1 ? iter / (iterations - 1) : 1;
    const step = 2.6 * (1 - progress) + 0.12;
    const reverse = iter % 2 === 1;

    for (let k = 0; k < count; k++) {
      const u = reverse ? count - 1 - k : k;
      const prev = closed ? (u - 1 + count) % count : Math.max(0, u - 1);
      const next = closed ? (u + 1) % count : Math.min(count - 1, u + 1);
      if (prev === u || next === u) continue;

      const current = offsets[u];
      const candidates = [
        current,
        clamp(current - step, minOffset[u], maxOffset[u]),
        clamp(current + step, minOffset[u], maxOffset[u]),
        target[u],
      ];

      let best = current;
      let bestCost = localCost(prev, u, next, current);
      for (let c = 1; c < candidates.length; c++) {
        const candidate = candidates[c];
        const cost = localCost(prev, u, next, candidate);
        if (cost < bestCost - 1e-12) {
          bestCost = cost;
          best = candidate;
        }
      }
      offsets[u] = best;
    }
  }

  // Remove residual sample-rate ripples: a racing line cannot physically
  // oscillate every few metres. Blend a longer distance-weighted average back
  // into the optimized offsets while respecting the drivable envelope.
  const smoothRadius = Math.max(1, Math.round(22 / Math.max(0.5, dsAvg)));
  for (let pass = 0; pass < 3; pass++) {
    const src = Array.from(offsets);
    for (let i = 0; i < count; i++) {
      let sum = 0;
      let weight = 0;
      for (let k = -smoothRadius; k <= smoothRadius; k++) {
        const j = closed ? (i + k + count) % count : clamp(i + k, 0, count - 1);
        const w = smoothRadius + 1 - Math.abs(k);
        sum += src[j] * w;
        weight += w;
      }
      const averaged = weight > 0 ? sum / weight : src[i];
      offsets[i] = clamp(
        0.7 * averaged + 0.3 * src[i],
        minOffset[i],
        maxOffset[i],
      );
    }
  }

  // Limit how fast the line can move across the track. Without this the
  // coordinate descent can jump from the inside to the outside between two
  // closely spaced samples at a hairpin, creating a fictitious 5 m radius that
  // collapses the calculated corner speed.
  const maxSlope = 0.15; // metres of lateral shift per metre travelled
  for (let pass = 0; pass < 4; pass++) {
    if (closed) {
      for (let i = 1; i < count; i++) {
        const ds = Math.max(0.01, stations[i].s - stations[i - 1].s);
        const limit = maxSlope * ds;
        offsets[i] = clamp(
          offsets[i],
          Math.max(minOffset[i], offsets[i - 1] - limit),
          Math.min(maxOffset[i], offsets[i - 1] + limit),
        );
      }
      for (let i = count - 1; i >= 0; i--) {
        const prev = (i - 1 + count) % count;
        const ds =
          i === 0
            ? Math.max(0.01, stations[0].s + length - stations[count - 1].s)
            : Math.max(0.01, stations[i].s - stations[prev].s);
        const limit = maxSlope * ds;
        offsets[i] = clamp(
          offsets[i],
          Math.max(minOffset[i], offsets[prev] - limit),
          Math.min(maxOffset[i], offsets[prev] + limit),
        );
      }
    } else {
      for (let i = 1; i < count; i++) {
        const ds = Math.max(0.01, stations[i].s - stations[i - 1].s);
        const limit = maxSlope * ds;
        offsets[i] = clamp(
          offsets[i],
          Math.max(minOffset[i], offsets[i - 1] - limit),
          Math.min(maxOffset[i], offsets[i - 1] + limit),
        );
      }
      for (let i = count - 2; i >= 0; i--) {
        const ds = Math.max(0.01, stations[i + 1].s - stations[i].s);
        const limit = maxSlope * ds;
        offsets[i] = clamp(
          offsets[i],
          Math.max(minOffset[i], offsets[i + 1] - limit),
          Math.min(maxOffset[i], offsets[i + 1] + limit),
        );
      }
    }
  }

  // The closing sample duplicates the first one.
  for (let i = count; i < n; i++) offsets[i] = offsets[i - count];
  return Array.from(offsets);
}

function offsetLatLon(st: ProfileStation, offsetM: number): LatLon {
  const rad = st.headingDeg * DEG;
  // Right-hand normal of a clockwise bearing: east = cos(h), north = -sin(h).
  const north = -Math.sin(rad) * offsetM;
  const east = Math.cos(rad) * offsetM;
  const lat = st.lat + north / M_PER_DEG_LAT;
  const lon = st.lon + east / (M_PER_DEG_LON_EQ * Math.cos(st.lat * DEG));
  return { lat, lon };
}

/**
 * Window used to measure a corner for the speed solver. Sparse control data
 * makes Catmull-Rom concentrate the whole turn into a short kink at each
 * vertex even when the intended corner is a wide arc. Expanding the window
 * until it has swept a meaningful angle recovers the corner's average radius,
 * while a genuinely tight hairpin still reaches that angle within a short arc
 * and keeps its radius. A side stops growing once extending it would shrink
 * the swept angle — the window has reached an inflection or the opposite
 * side of an S-bend, so averaging across it would invent a fast sweeper out
 * of two tight corners (or vice versa).
 */
const CURVATURE_TARGET_TURN_DEG = 90;
const CURVATURE_MAX_WINDOW_M = 55;
/** Below this arc the window always grows; only beyond it may a side stop. */
const CURVATURE_MIN_WINDOW_M = 30;
/**
 * Tight-window override: stations whose adaptive-window radius is below
 * this threshold are re-measured with a fixed long window instead.
 * Calibrated on Spa La Source (docs/LINE_SOLVER_DIAGNOSTICS.md §8):
 * the adaptive window stops at ~13 m there (90° swept within ~24 m)
 * while the road radius is ~30 m; the 60 m window recovers ~31 m and
 * 80 km/h vs FP3 82 km/h. Sensitivity: threshold 20 m leaves La Source
 * at 69 km/h, 30 m also triggers Spa Bus Stop; window 50 m gives
 * 75 km/h, 70 m gives 80 km/h. No other station on Spa or Madring
 * triggers at 25 m.
 */
const CURVATURE_TIGHT_RADIUS_M = 25;
const CURVATURE_LONG_WINDOW_M = 60;

/** Signed curvature (1/m) for a polyline sampled from the track. */
export function curvatureSeries(points: LatLon[], closed: boolean): number[] {
  const n = points.length;
  if (n === 0) return [];
  const count = closed && n > 1 ? n - 1 : n;
  const curv = new Array<number>(n).fill(0);

  const stepBack = (j: number) =>
    closed ? (j - 1 + count) % count : Math.max(0, j - 1);
  const stepForward = (j: number) =>
    closed ? (j + 1) % count : Math.min(count - 1, j + 1);
  const turnAt = (prev: number, i: number, next: number) =>
    ((bearingDeg(points[i], points[next]) -
      bearingDeg(points[prev], points[i]) +
      540) %
      360) -
    180;

  /** Curvature from a fixed-length symmetric window (no stops/target). */
  const fixedWindowCurvature = (i: number): number => {
    let jPrev = i;
    let jNext = i;
    let dPrev = 0;
    let dNext = 0;
    let dTheta = 0;
    for (let guard = 0; guard < count; guard++) {
      const arc = (dPrev + dNext) * 0.5;
      if (dPrev > 0 && dNext > 0 && arc >= CURVATURE_LONG_WINDOW_M) break;
      const prevIndex = stepBack(jPrev);
      const nextIndex = stepForward(jNext);
      const canPrev =
        prevIndex !== jPrev && !(dNext > 0 && prevIndex === jNext);
      const canNext =
        nextIndex !== jNext && !(dPrev > 0 && nextIndex === jPrev);
      if (!canPrev && !canNext) break;
      if (canPrev && (!canNext || dPrev <= dNext)) {
        dPrev += haversineM(points[jPrev], points[prevIndex]);
        jPrev = prevIndex;
      } else if (canNext) {
        dNext += haversineM(points[jNext], points[nextIndex]);
        jNext = nextIndex;
      } else {
        break;
      }
      dTheta = turnAt(jPrev, i, jNext);
    }
    const arc = (dPrev + dNext) * 0.5;
    return arc >= 0.05 ? (dTheta * DEG) / arc : 0;
  };

  for (let i = 0; i < count; i++) {
    let jPrev = i;
    let jNext = i;
    let dPrev = 0;
    let dNext = 0;
    let dTheta = 0;

    let prevDone = false;
    let nextDone = false;
    for (let guard = 0; guard < count; guard++) {
      const arc = (dPrev + dNext) * 0.5;
      if (
        dPrev > 0 &&
        dNext > 0 &&
        (Math.abs(dTheta) >= CURVATURE_TARGET_TURN_DEG ||
          arc >= CURVATURE_MAX_WINDOW_M ||
          (prevDone && nextDone))
      ) {
        break;
      }

      const prevIndex = stepBack(jPrev);
      const nextIndex = stepForward(jNext);
      let canPrev =
        !prevDone && prevIndex !== jPrev && !(dNext > 0 && prevIndex === jNext);
      let canNext =
        !nextDone && nextIndex !== jNext && !(dPrev > 0 && nextIndex === jPrev);
      if (!canPrev && !canNext) break;

      // Grow both sides evenly so the measured tangent sits at the station
      // instead of drifting toward one edge of the corner. A side that would
      // shrink the swept angle has crossed an inflection (or the opposite
      // turn of an S-bend); stop growing that side instead of averaging the
      // two turns against each other.
      let grew = false;
      const tryPrevFirst = canPrev && (!canNext || dPrev <= dNext);
      for (let attempt = 0; attempt < 2 && !grew; attempt++) {
        const usePrev = attempt === 0 ? tryPrevFirst : !tryPrevFirst;
        if (usePrev) {
          if (!canPrev) continue;
          const candidate = turnAt(prevIndex, i, jNext);
          if (
            dPrev > 0 &&
            dNext > 0 &&
            arc >= CURVATURE_MIN_WINDOW_M &&
            Math.abs(candidate) < Math.abs(dTheta) - 1e-9
          ) {
            prevDone = true;
            canPrev = false;
            continue;
          }
          dPrev += haversineM(points[jPrev], points[prevIndex]);
          jPrev = prevIndex;
          dTheta = candidate;
          grew = true;
        } else {
          if (!canNext) continue;
          const candidate = turnAt(jPrev, i, nextIndex);
          if (
            dPrev > 0 &&
            dNext > 0 &&
            arc >= CURVATURE_MIN_WINDOW_M &&
            Math.abs(candidate) < Math.abs(dTheta) - 1e-9
          ) {
            nextDone = true;
            canNext = false;
            continue;
          }
          dNext += haversineM(points[jNext], points[nextIndex]);
          jNext = nextIndex;
          dTheta = candidate;
          grew = true;
        }
      }
      if (!grew) break;
    }

    // Chord directions are tangents at the midpoints of the two spans, so the
    // turn happens over half of the fore/aft distance.
    const arc = (dPrev + dNext) * 0.5;
    if (arc < 0.05) continue;
    curv[i] = (dTheta * DEG) / arc;
    if (Math.abs(curv[i]) > 1 / CURVATURE_TIGHT_RADIUS_M) {
      curv[i] = fixedWindowCurvature(i);
    }
  }
  for (let i = count; i < n; i++) curv[i] = curv[i - count];
  return curv;
}

export function computeRacingLine(
  stations: ProfileStation[],
  closed: boolean,
  limits?: SideLimits,
  settings?: RacingLineSettings,
): RacingLine {
  const offsets = computeRacingOffsets(stations, closed, limits, settings);
  const points = stations.map((st, i) => ({
    ...offsetLatLon(st, offsets[i]),
    offsetM: offsets[i],
  }));
  const curvature = curvatureSeries(points, closed);
  const count = closed && points.length > 1 ? points.length - 1 : points.length;
  let cost = 0;
  for (let i = 0; i < count; i++) {
    const next = closed ? (i + 1) % count : Math.min(count - 1, i + 1);
    const ds = haversineM(points[i], points[next]);
    cost += curvature[i] * curvature[i] * ds;
  }
  return { points, curvature, offsets, cost };
}
