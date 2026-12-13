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

import type { LatLon, TrackPoint } from "../model/types";
import { haversineM } from "./geo";

export interface Sample extends LatLon {
  /** index of the control segment this sample belongs to */
  segment: number;
  /** 0..1 position inside the control segment */
  t: number;
}

export const CATMULL_SAMPLES = 16;

function p(point: TrackPoint): LatLon {
  return { lat: point.lat, lon: point.lon };
}

function catmullRom(p0: LatLon, p1: LatLon, p2: LatLon, p3: LatLon, t: number): LatLon {
  // Centripetal Catmull-Rom (Barry–Goldman). Unlike the uniform variant this
  // does not produce cusps or self-intersections when control points are
  // unevenly spaced, which is exactly what happens on hand-drawn circuits.
  const alpha = 0.5;
  const knot = (a: LatLon, b: LatLon): number =>
    Math.pow(Math.max(1e-6, haversineM(a, b)), alpha);
  const d01 = knot(p0, p1);
  const d12 = knot(p1, p2);
  const d23 = knot(p2, p3);
  const t0 = 0;
  const t1 = d01;
  const t2 = t1 + d12;
  const t3 = t2 + d23;
  const tt = t1 + (t2 - t1) * t;

  const lerp = (a: LatLon, b: LatLon, ta: number, tb: number): LatLon => {
    const u = (tt - ta) / Math.max(1e-9, tb - ta);
    return { lat: a.lat + (b.lat - a.lat) * u, lon: a.lon + (b.lon - a.lon) * u };
  };

  const a1 = lerp(p0, p1, t0, t1);
  const a2 = lerp(p1, p2, t1, t2);
  const a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2);
  const b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

/** Dense centerline samples following a Catmull-Rom spline through control points. */
export function sampleTrack(points: TrackPoint[], closed: boolean): Sample[] {
  const out: Sample[] = [];
  if (points.length < 2) {
    return points.map((pt, i) => ({ ...p(pt), segment: i, t: 0 }));
  }

  const n = points.length;
  const segCount = closed ? n : n - 1;

  for (let i = 0; i < segCount; i++) {
    const i0 = closed ? (i - 1 + n) % n : Math.max(0, i - 1);
    const i1 = i;
    const i2 = (i + 1) % n;
    const i3 = closed ? (i + 2) % n : Math.min(n - 1, i + 2);

    const p0 = p(points[i0]);
    const p1 = p(points[i1]);
    const p2 = p(points[i2]);
    const p3 = p(points[i3]);

    for (let s = 0; s < CATMULL_SAMPLES; s++) {
      const t = s / CATMULL_SAMPLES;
      out.push({ ...catmullRom(p0, p1, p2, p3, t), segment: i, t });
    }
  }

  if (closed) {
    out.push({ ...p(points[0]), segment: segCount - 1, t: 1 });
  } else {
    out.push({ ...p(points[n - 1]), segment: n - 2, t: 1 });
  }
  return out;
}

export function sampleLengthM(samples: Sample[]): number {
  let total = 0;
  for (let i = 1; i < samples.length; i++) total += haversineM(samples[i - 1], samples[i]);
  return total;
}

export interface InsertCandidate {
  lat: number;
  lon: number;
  segment: number;
  /** index to insert at in the control point array */
  insertIndex: number;
  distanceM: number;
}

/** Finds the closest point on the sampled centerline for inserting a control point. */
export function closestInsert(
  points: TrackPoint[],
  closed: boolean,
  target: LatLon,
): InsertCandidate | null {
  const samples = sampleTrack(points, closed);
  if (samples.length < 2) return null;

  const latRef = (target.lat * Math.PI) / 180;
  const mx = Math.cos(latRef) * 111320;
  const my = 110540;
  const tx = target.lon * mx;
  const ty = target.lat * my;

  let best: InsertCandidate | null = null;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    const ax = a.lon * mx;
    const ay = a.lat * my;
    const bx = b.lon * mx;
    const by = b.lat * my;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 === 0 ? 0 : ((tx - ax) * dx + (ty - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const px = ax + dx * t;
    const py = ay + dy * t;
    const dist = Math.hypot(tx - px, ty - py);
    if (!best || dist < best.distanceM) {
      best = {
        lat: py / my,
        lon: px / mx,
        segment: b.segment,
        insertIndex: b.segment + 1,
        distanceM: dist,
      };
    }
  }
  return best;
}
