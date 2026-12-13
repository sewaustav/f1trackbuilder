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

import type { TrackStructure } from "../model/types";
import type { ShapeStation } from "../geometry/trackShape";
import type { TrackProfile } from "./profile";
import { structureAt } from "./structures";

/**
 * Conservative limits for the preliminary realism check. Real circuits rarely
 * exceed these values, so crossing them is a useful warning rather than a
 * hard validation error.
 */
export const MAX_REALISTIC_GRADE_PCT = 25;
export const MAX_REALISTIC_BANKING_DEG = 30;

export type TrackWarningSeverity = "info" | "warning" | "error";

export interface TrackWarning {
  code: string;
  severity: TrackWarningSeverity;
  message: string;
  /** distance along the centerline where the issue starts */
  s?: number;
}

export interface TrackCrossing {
  sA: number;
  sB: number;
  lat: number;
  lon: number;
  /** true when a bridge or tunnel covers at least one of the crossing arms */
  covered: boolean;
}

interface LocalPoint {
  x: number;
  y: number;
}

interface Segment {
  index: number;
  a: LocalPoint;
  b: LocalPoint;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function segmentIntersection(
  a: LocalPoint,
  b: LocalPoint,
  c: LocalPoint,
  d: LocalPoint,
): LocalPoint | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const denominator = rx * sy - ry * sx;
  if (Math.abs(denominator) < 1e-9) return null;

  const qpx = c.x - a.x;
  const qpy = c.y - a.y;
  const t = (qpx * sy - qpy * sx) / denominator;
  const u = (qpx * ry - qpy * rx) / denominator;
  // Ignore endpoint touches: those are just neighbouring sampled segments.
  if (t <= 0.001 || t >= 0.999 || u <= 0.001 || u >= 0.999) return null;
  return { x: a.x + t * rx, y: a.y + t * ry };
}

function adjacentSegments(i: number, j: number, count: number, closed: boolean): boolean {
  const diff = Math.abs(i - j);
  if (diff <= 1) return true;
  return closed && diff === count - 1;
}

/**
 * Finds true 2D self-intersections and checks whether the crossing is covered
 * by a bridge/tunnel. This is also the extension point for future FIA
 * homologation checks (each rule can emit a TrackWarning).
 */
export function validateTrack(
  stations: ShapeStation[],
  closed: boolean,
  structures: TrackStructure[],
): { warnings: TrackWarning[]; crossings: TrackCrossing[] } {
  const n = stations.length;
  const count = closed && n > 1 ? n - 1 : n;
  if (count < 4) return { warnings: [], crossings: [] };

  const lat0 = stations[0].lat;
  const lon0 = stations[0].lon;
  const lonScale = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const local: LocalPoint[] = stations.map((st) => ({
    x: (st.lon - lon0) * lonScale,
    y: (st.lat - lat0) * 110540,
  }));

  const segments: Segment[] = [];
  const segmentCount = closed ? count : count - 1;
  for (let i = 0; i < segmentCount; i++) {
    const j = (i + 1) % count;
    const a = local[i];
    const b = local[j];
    segments.push({
      index: i,
      a,
      b,
      minX: Math.min(a.x, b.x),
      maxX: Math.max(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxY: Math.max(a.y, b.y),
    });
  }

  // Uniform grid keeps intersection testing near-linear for long tracks.
  const cellSize = 80;
  const grid = new Map<string, Segment[]>();
  const key = (x: number, y: number) => `${Math.floor(x / cellSize)}:${Math.floor(y / cellSize)}`;
  for (const segment of segments) {
    const midX = (segment.minX + segment.maxX) * 0.5;
    const midY = (segment.minY + segment.maxY) * 0.5;
    const k = key(midX, midY);
    const bucket = grid.get(k);
    if (bucket) bucket.push(segment);
    else grid.set(k, [segment]);
  }

  const crossings: TrackCrossing[] = [];
  const seen = new Set<string>();
  const expectedLength = stations[count - 1].s - stations[0].s;
  void expectedLength;

  for (const segment of segments) {
    const midX = (segment.minX + segment.maxX) * 0.5;
    const midY = (segment.minY + segment.maxY) * 0.5;
    const cx = Math.floor(midX / cellSize);
    const cy = Math.floor(midY / cellSize);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = grid.get(`${cx + dx}:${cy + dy}`);
        if (!bucket) continue;
        for (const other of bucket) {
          if (other.index <= segment.index) continue;
          if (adjacentSegments(segment.index, other.index, count, closed)) continue;
          if (
            segment.maxX < other.minX ||
            segment.minX > other.maxX ||
            segment.maxY < other.minY ||
            segment.minY > other.maxY
          ) {
            continue;
          }
          const hit = segmentIntersection(
            segment.a,
            segment.b,
            other.a,
            other.b,
          );
          if (!hit) continue;
          const sA = stations[segment.index].s;
          const sB = stations[other.index].s;
          const dedupe = `${Math.round(hit.x / 5)}:${Math.round(hit.y / 5)}`;
          if (seen.has(dedupe)) continue;
          seen.add(dedupe);
          const covered =
            structureAt(sA, structures, expectedLength, closed) !== null ||
            structureAt(sB, structures, expectedLength, closed) !== null;
          const lat = lat0 + hit.y / 110540;
          const lon = lon0 + hit.x / lonScale;
          crossings.push({ sA, sB, lat, lon, covered });
        }
      }
    }
  }

  const warnings: TrackWarning[] = [];
  for (const crossing of crossings) {
    if (crossing.covered) continue;
    warnings.push({
      code: "crossing-without-structure",
      severity: "warning",
      message: `Пересечение трассы на ${Math.round(crossing.sA)} м и ${Math.round(
        crossing.sB,
      )} м без моста или тоннеля`,
      s: crossing.sA,
    });
  }

  return { warnings, crossings };
}

/**
 * Preliminary elevation/banking realism checks. These warn about values that
 * are far outside normal circuit geometry; detailed FIA limits live in the
 * homologation layer.
 */
export function validateProfile(profile: TrackProfile): TrackWarning[] {
  const warnings: TrackWarning[] = [];
  let steepestGrade: { value: number; s: number } | null = null;
  let highestBanking: { value: number; s: number } | null = null;

  for (const station of profile.stations) {
    if (
      Number.isFinite(station.gradePct) &&
      (!steepestGrade || Math.abs(station.gradePct) > Math.abs(steepestGrade.value))
    ) {
      steepestGrade = { value: station.gradePct, s: station.s };
    }
    if (
      Number.isFinite(station.bankingDeg) &&
      (!highestBanking || Math.abs(station.bankingDeg) > Math.abs(highestBanking.value))
    ) {
      highestBanking = { value: station.bankingDeg, s: station.s };
    }
  }

  if (
    steepestGrade &&
    Math.abs(steepestGrade.value) > MAX_REALISTIC_GRADE_PCT
  ) {
    warnings.push({
      code: "unrealistic-grade",
      severity: "warning",
      message: `Уклон ${Math.abs(steepestGrade.value).toFixed(1)}% на ${Math.round(
        steepestGrade.s,
      )} м превышает разумный предел ${MAX_REALISTIC_GRADE_PCT}%`,
      s: steepestGrade.s,
    });
  }

  if (
    highestBanking &&
    Math.abs(highestBanking.value) > MAX_REALISTIC_BANKING_DEG
  ) {
    warnings.push({
      code: "unrealistic-banking",
      severity: "warning",
      message: `Бэнкинг ${Math.abs(highestBanking.value).toFixed(1)}° на ${Math.round(
        highestBanking.s,
      )} м превышает разумный предел ${MAX_REALISTIC_BANKING_DEG}°`,
      s: highestBanking.s,
    });
  }

  return warnings;
}
