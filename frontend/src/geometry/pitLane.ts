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

import type { FeatureCollection, LineString, Point } from "geojson";

import { haversineM } from "./geo";
import type { PitLane } from "../model/types";

const M_PER_DEG_LAT = 110540;
const M_PER_DEG_LON_EQ = 111320;
const DEG = Math.PI / 180;

function emptyLines(): FeatureCollection<LineString> {
  return { type: "FeatureCollection", features: [] };
}

function emptyPoints(): FeatureCollection<Point> {
  return { type: "FeatureCollection", features: [] };
}

/** Total length of the freehand pit lane polyline, meters. */
export function pitLaneLengthM(pitLane: PitLane): number {
  let total = 0;
  for (let i = 1; i < pitLane.points.length; i++) {
    total += haversineM(pitLane.points[i - 1], pitLane.points[i]);
  }
  return total;
}

export function buildPitLaneLine(pitLane: PitLane): FeatureCollection<LineString> {
  if (pitLane.points.length < 2) return emptyLines();
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: pitLane.points.map((p) => [p.lon, p.lat]),
        },
      },
    ],
  };
}

export interface PitPoint {
  lat: number;
  lon: number;
}

/** Interpolated point at `distanceM` along the pit lane, clamped to its ends. */
export function pointAlongPitLane(
  pitLane: PitLane,
  distanceM: number,
): PitPoint | null {
  const points = pitLane.points;
  if (points.length === 0) return null;
  if (points.length === 1) return { lat: points[0].lat, lon: points[0].lon };

  let remaining = Math.max(0, distanceM);
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const segment = haversineM(a, b);
    if (segment <= 0) continue;
    if (remaining <= segment) {
      const t = remaining / segment;
      return {
        lat: a.lat + (b.lat - a.lat) * t,
        lon: a.lon + (b.lon - a.lon) * t,
      };
    }
    remaining -= segment;
  }
  const last = points[points.length - 1];
  return { lat: last.lat, lon: last.lon };
}

/** Marker for the point where the pit speed limiter becomes active. */
export function buildPitLimiterMarker(pitLane: PitLane): FeatureCollection<Point> {
  if (pitLane.limiterStartM === null || pitLane.points.length < 2) {
    return emptyPoints();
  }
  const point = pointAlongPitLane(pitLane, pitLane.limiterStartM);
  if (!point) return emptyPoints();
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { limit: pitLane.speedLimitKph },
        geometry: { type: "Point", coordinates: [point.lon, point.lat] },
      },
    ],
  };
}

export interface PitHit {
  /** distance from the start of the pit lane, meters */
  distanceM: number;
  /** distance from the clicked coordinate to the polyline, meters */
  offsetM: number;
}

/**
 * Nearest point on the pit lane to a click. Uses a local equirectangular frame
 * so the projection math stays cheap even for long pit lanes.
 */
export function nearestPitDistance(
  pitLane: PitLane,
  lat: number,
  lon: number,
): PitHit | null {
  const points = pitLane.points;
  if (points.length < 2) return null;

  const lat0 = points[0].lat;
  const lon0 = points[0].lon;
  const lonScale = M_PER_DEG_LON_EQ * Math.cos(lat0 * DEG);
  const px = (lon - lon0) * lonScale;
  const py = (lat - lat0) * M_PER_DEG_LAT;

  let best: PitHit | null = null;
  let cumulative = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const ax = (a.lon - lon0) * lonScale;
    const ay = (a.lat - lat0) * M_PER_DEG_LAT;
    const bx = (b.lon - lon0) * lonScale;
    const by = (b.lat - lat0) * M_PER_DEG_LAT;
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSq = dx * dx + dy * dy;
    const segment = haversineM(a, b);
    if (lengthSq > 1e-9) {
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lengthSq));
      const cx = ax + t * dx;
      const cy = ay + t * dy;
      const offset = Math.hypot(px - cx, py - cy);
      if (!best || offset < best.offsetM) {
        best = { distanceM: cumulative + segment * t, offsetM: offset };
      }
    }
    cumulative += segment;
  }
  return best;
}
