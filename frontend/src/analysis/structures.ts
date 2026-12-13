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

import type { TrackStructure, TrackStructureKind } from "../model/types";

function smoothstep(t: number): number {
  const v = Math.max(0, Math.min(1, t));
  return v * v * (3 - 2 * v);
}

/** Distance from `from` to `to` in the direction of travel, or -1 when unreachable. */
function forwardDistance(
  from: number,
  to: number,
  length: number,
  closed: boolean,
): number {
  if (length <= 0) return to === from ? 0 : -1;
  if (closed) {
    const delta = to - from;
    return ((delta % length) + length) % length;
  }
  return to >= from ? to - from : -1;
}

export interface StructureSpan {
  startS: number;
  spanM: number;
  rampM: number;
}

export function structureSpan(
  structure: TrackStructure,
  length: number,
  closed: boolean,
): StructureSpan | null {
  if (
    !Number.isFinite(structure.startS) ||
    !Number.isFinite(structure.endS) ||
    !Number.isFinite(length)
  ) {
    return null;
  }
  const spanM = forwardDistance(
    structure.startS,
    structure.endS,
    length,
    closed,
  );
  if (spanM <= 0) return null;
  return {
    startS: structure.startS,
    spanM,
    rampM: Math.min(45, Math.max(6, spanM * 0.35)),
  };
}

/** Vertical offset contributed by bridges (up) and tunnels (down) at `s`. */
export function structureDeltaAt(
  s: number,
  structures: TrackStructure[],
  length: number,
  closed: boolean,
): number {
  let delta = 0;
  for (const structure of structures) {
    const span = structureSpan(structure, length, closed);
    if (!span) continue;
    const fromStart = forwardDistance(span.startS, s, length, closed);
    if (fromStart < 0 || fromStart > span.spanM) continue;
    const fromEnd = span.spanM - fromStart;
    const factor = smoothstep(Math.min(fromStart, fromEnd) / span.rampM);
    const sign = structure.kind === "bridge" ? 1 : -1;
    const clearance = Number.isFinite(structure.clearanceM)
      ? Math.max(0, structure.clearanceM)
      : 0;
    delta += sign * clearance * factor;
  }
  return delta;
}

/** Structure covering a distance, if any. */
export function structureAt(
  s: number,
  structures: TrackStructure[],
  length: number,
  closed: boolean,
): TrackStructureKind | null {
  for (const structure of structures) {
    const span = structureSpan(structure, length, closed);
    if (!span) continue;
    const fromStart = forwardDistance(span.startS, s, length, closed);
    if (fromStart < 0 || fromStart > span.spanM) continue;
    return structure.kind;
  }
  return null;
}
