import type { StraightSection } from "../model/types";
import { sectionCovers } from "./kerbs";

export interface StraightSectionCheck {
  /**
   * true when every short (100 m) window inside the section has a
   * short-distance radius at or above the threshold
   */
  ok: boolean;
  /** smallest short-window radius inside the section, m (Infinity when straight) */
  minRadiusM: number;
  /** distance where that tightest window starts, m */
  minRadiusS: number;
}

const WINDOW_M = 100;
const MIN_JUDGED_SPAN_M = 30;

/**
 * Editor validation for SM straight sections: straight mode may only be
 * placed where the racing line is genuinely straight for short stretches
 * — a long straight with a gentle bend is fine. The section is judged by
 * the radius measured over short (100 m) windows fully inside it:
 * R = span / |heading change| over the window. A sustained gentle bend
 * (R ≥ threshold over 100 m) passes even if a whole-section measurement
 * would dip; a real corner (tight turn within any 100 m) blocks.
 */
export function checkStraightSection(
  stations: { s: number }[],
  curvature: number[],
  section: Omit<StraightSection, "id">,
  closed: boolean,
  thresholdM: number,
): StraightSectionCheck {
  const n = stations.length;
  if (n < 2) {
    return { ok: true, minRadiusM: Infinity, minRadiusS: section.startS };
  }
  const length = stations[n - 1].s;
  const spanTotal = closed && length > 0
    ? ((section.endS - section.startS) % length + length) % length
    : section.endS - section.startS;
  if (spanTotal <= 0) {
    return { ok: false, minRadiusM: 0, minRadiusS: section.startS };
  }

  // Travel-ordered duplicated arrays so windows can cross the finish.
  // Closed profiles carry a closing duplicate station at s = length;
  // segment turns are built over the real stations only (the last real
  // segment wraps from the final station back to the first).
  const count = closed && n > 1 ? n - 1 : n;
  const baseSs = stations.slice(0, count).map((station) => station.s);
  const baseSegTurn: number[] = [];
  for (let i = 0; i < count; i++) {
    const ds = closed
      ? i + 1 < count
        ? baseSs[i + 1] - baseSs[i]
        : length - baseSs[i] + baseSs[0]
      : i + 1 < count
        ? baseSs[i + 1] - baseSs[i]
        : 0;
    baseSegTurn.push(Math.abs(curvature[i] ?? 0) * Math.max(0, ds));
  }
  const ss2: number[] = [];
  const segTurn: number[] = [];
  const copies = closed ? 2 : 1;
  for (let copy = 0; copy < copies; copy++) {
    for (let i = 0; i < count; i++) {
      ss2.push(baseSs[i] + copy * length);
      segTurn.push(baseSegTurn[i]);
    }
  }

  let minRadiusM = Infinity;
  let minRadiusS = section.startS;
  for (let i = 0; i < count; i++) {
    const s = stations[i].s;
    if (!sectionCovers(s, section)) continue;
    const travelled = closed && length > 0
      ? ((s - section.startS) % length + length) % length
      : s - section.startS;
    const allowed = Math.min(WINDOW_M, spanTotal - travelled);
    if (allowed < MIN_JUDGED_SPAN_M) continue;
    let turn = 0;
    let span = 0;
    for (let j = i; j < segTurn.length && span < allowed; j++) {
      const ds = ss2[j + 1] - ss2[j];
      if (ds <= 0) continue;
      if (span + ds > allowed) {
        turn += segTurn[j] * ((allowed - span) / ds);
        span = allowed;
        break;
      }
      turn += segTurn[j];
      span += ds;
    }
    if (span <= 0) continue;
    const radius = turn > 1e-12 ? span / turn : Infinity;
    if (radius < minRadiusM) {
      minRadiusM = radius;
      minRadiusS = closed && length > 0 ? s % length : s;
    }
  }
  return {
    ok: minRadiusM >= thresholdM,
    minRadiusM,
    minRadiusS,
  };
}

/** True when distance `s` lies inside any SM straight section. */
export function inStraightSection(
  s: number,
  sections: StraightSection[],
  closed: boolean,
): boolean {
  void closed;
  return sections.some((section) => sectionCovers(s, section));
}
