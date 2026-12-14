import {
  RUNOFF_SPECS,
  type RunOffSection,
  type RunOffType,
} from "../model/types";
import { sectionCovers, type SideLimits } from "./kerbs";

export interface RunoffAllowance {
  left: number;
  right: number;
}

/** Usable racing-line width contributed by run-off zones at distance `s`. */
export function runoffAllowanceAt(
  s: number,
  runoffs: RunOffSection[],
): RunoffAllowance {
  let left = 0;
  let right = 0;
  for (const runoff of runoffs) {
    if (!sectionCovers(s, runoff)) continue;
    for (const side of ["left", "right"] as const) {
      const edge = runoff[side];
      if (!edge) continue;
      const spec = RUNOFF_SPECS[edge.type];
      if (!spec) continue;
      if (side === "left") left += spec.allowanceM;
      else right += spec.allowanceM;
    }
  }
  return { left, right };
}

export function buildRunoffLimits(
  stations: { s: number }[],
  runoffs: RunOffSection[],
): SideLimits {
  const left = new Array<number>(stations.length).fill(0);
  const right = new Array<number>(stations.length).fill(0);
  for (let i = 0; i < stations.length; i++) {
    const allowance = runoffAllowanceAt(stations[i].s, runoffs);
    left[i] = allowance.left;
    right[i] = allowance.right;
  }
  return { left, right };
}

/** Relative grip of the run-off surface under a point, for future escape analysis. */
export function runoffGripAt(s: number, runoffs: RunOffSection[]): number | null {
  let best: RunOffType | null = null;
  let bestWidth = 0;
  for (const runoff of runoffs) {
    if (!sectionCovers(s, runoff)) continue;
    for (const side of ["left", "right"] as const) {
      const edge = runoff[side];
      if (!edge) continue;
      if (edge.widthM > bestWidth) {
        best = edge.type;
        bestWidth = edge.widthM;
      }
    }
  }
  return best ? RUNOFF_SPECS[best].grip : null;
}
