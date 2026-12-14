import type { StraightSection } from "../model/types";
import { sectionCovers } from "./kerbs";

export interface StraightSectionCheck {
  /** true when no station inside the section is tighter than the threshold */
  ok: boolean;
  /** smallest line radius inside the section, m (Infinity when straight) */
  minRadiusM: number;
  /** distance of that tightest station, m */
  minRadiusS: number;
}

/**
 * Editor validation for SM straight sections: straight mode may only be
 * placed where the racing line is genuinely straight. The tightest line
 * radius inside the section must stay above the straight-mode radius
 * threshold; corners inside the range block the placement.
 */
export function checkStraightSection(
  stations: { s: number }[],
  curvature: number[],
  section: Omit<StraightSection, "id">,
  closed: boolean,
  thresholdM: number,
): StraightSectionCheck {
  void closed;
  let minRadiusM = Infinity;
  let minRadiusS = section.startS;
  for (let i = 0; i < stations.length; i++) {
    if (!sectionCovers(stations[i].s, section)) continue;
    const k = Math.abs(curvature[i] ?? 0);
    const radius = k > 0 ? 1 / k : Infinity;
    if (radius < minRadiusM) {
      minRadiusM = radius;
      minRadiusS = stations[i].s;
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
