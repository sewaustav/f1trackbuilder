import { bearingDeg, haversineM } from "../geometry/geo";
import type { LatLon } from "../model/types";

const DEG = Math.PI / 180;

export interface RacingPoint extends LatLon {
  offsetM: number;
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
/**
 * Fast-sweeper override: stations whose adaptive-window radius exceeds
 * this threshold are re-measured with a longer fixed window, so a fast
 * sweeper (e.g. Pouhon entry) is not measured as a short kink at the
 * turn-in. Bounded to genuinely fast arcs; tighter corners keep the
 * adaptive window (and the tight override above).
 */
const CURVATURE_FAST_RADIUS_M = 120;
const CURVATURE_FAST_WINDOW_M = 70;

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
  const fixedWindowCurvature = (
    i: number,
    windowM: number = CURVATURE_LONG_WINDOW_M,
  ): number => {
    let jPrev = i;
    let jNext = i;
    let dPrev = 0;
    let dNext = 0;
    let dTheta = 0;
    for (let guard = 0; guard < count; guard++) {
      const arc = (dPrev + dNext) * 0.5;
      if (dPrev > 0 && dNext > 0 && arc >= windowM) break;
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
    } else if (
      Math.abs(curv[i]) > 0 &&
      1 / Math.abs(curv[i]) > CURVATURE_FAST_RADIUS_M
    ) {
      curv[i] = fixedWindowCurvature(i, CURVATURE_FAST_WINDOW_M);
    }
  }
  for (let i = count; i < n; i++) curv[i] = curv[i - count];
  return curv;
}
