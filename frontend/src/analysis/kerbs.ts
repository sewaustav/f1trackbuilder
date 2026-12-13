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

import { KERB_SPECS, type KerbSection } from "../model/types";

export interface SideLimits {
  left: number[];
  right: number[];
}

/** Added/removed usable width per side, from kerbs and run-off zones. */
export type KerbLimits = SideLimits;

interface DistanceSection {
  startS: number;
  endS: number;
}

/** True when distance `s` lies inside a section; `endS < startS` wraps through the finish. */
export function sectionCovers(s: number, section: DistanceSection): boolean {
  if (section.endS >= section.startS) {
    return s >= section.startS && s <= section.endS;
  }
  return s >= section.startS || s <= section.endS;
}

/** Backwards-compatible alias for kerb sections. */
export const kerbCovers = sectionCovers;

export interface KerbAllowance {
  left: number;
  right: number;
}

/**
 * Extra usable width contributed by kerbs covering distance `s`: the full
 * physical kerb width on each covered side. The racing-line corridor
 * (racing.ts) subtracts the car allowance from the asphalt half-width, so
 * the boundary per side is asphalt edge + kerb width − car allowance;
 * without a kerb only the asphalt edge minus the allowance remains.
 */
export function kerbAllowanceAt(s: number, kerbs: KerbSection[]): KerbAllowance {
  let left = 0;
  let right = 0;
  for (const kerb of kerbs) {
    if (!sectionCovers(s, kerb)) continue;
    const spec = KERB_SPECS[kerb.type];
    if (!spec) continue;
    if (kerb.side === "left" || kerb.side === "both") left += spec.widthM;
    if (kerb.side === "right" || kerb.side === "both") right += spec.widthM;
  }
  return { left, right };
}

export function buildKerbLimits(
  stations: { s: number }[],
  kerbs: KerbSection[],
): SideLimits {
  const left = new Array<number>(stations.length).fill(0);
  const right = new Array<number>(stations.length).fill(0);
  for (let i = 0; i < stations.length; i++) {
    const allowance = kerbAllowanceAt(stations[i].s, kerbs);
    left[i] = allowance.left;
    right[i] = allowance.right;
  }
  return { left, right };
}

/** Adds any number of per-side limit arrays, padding shorter arrays with zero. */
export function combineSideLimits(
  length: number,
  ...limits: (SideLimits | undefined)[]
): SideLimits {
  const left = new Array<number>(length).fill(0);
  const right = new Array<number>(length).fill(0);
  for (const limit of limits) {
    if (!limit) continue;
    for (let i = 0; i < length; i++) {
      left[i] += limit.left[i] ?? 0;
      right[i] += limit.right[i] ?? 0;
    }
  }
  return { left, right };
}
