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

import type { LatLon } from "../model/types";

const EARTH_RADIUS_M = 6371008.8;

export function haversineM(a: LatLon, b: LatLon): number {
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const dLat = lat2 - lat1;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function lineLengthM(line: LatLon[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += haversineM(line[i - 1], line[i]);
  return total;
}

export function distanceToSegmentM(p: LatLon, a: LatLon, b: LatLon): number {
  // Local equirectangular projection — good enough at track scale.
  const latRef = (p.lat * Math.PI) / 180;
  const mx = Math.cos(latRef) * 111320;
  const my = 110540;
  const px = (p.lon - a.lon) * mx;
  const py = (p.lat - a.lat) * my;
  const bx = (b.lon - a.lon) * mx;
  const by = (b.lat - a.lat) * my;
  const len2 = bx * bx + by * by;
  if (len2 === 0) return Math.hypot(px, py);
  let t = (px * bx + py * by) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - t * bx, py - t * by);
}

export function pointAtSegment(p: LatLon, a: LatLon, b: LatLon): LatLon {
  const latRef = (p.lat * Math.PI) / 180;
  const mx = Math.cos(latRef) * 111320;
  const my = 110540;
  const px = (p.lon - a.lon) * mx;
  const py = (p.lat - a.lat) * my;
  const bx = (b.lon - a.lon) * mx;
  const by = (b.lat - a.lat) * my;
  const len2 = bx * bx + by * by;
  if (len2 === 0) return { lat: a.lat, lon: a.lon };
  let t = (px * bx + py * by) / len2;
  t = Math.max(0, Math.min(1, t));
  return { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t };
}

export function bearingDeg(a: LatLon, b: LatLon): number {
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
