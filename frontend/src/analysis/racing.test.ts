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

import { describe, expect, it } from "vitest";

import { sampleTrack } from "../geometry/spline";
import type { TrackPoint } from "../model/types";
import { curvatureSeries } from "./racing";

const lat = 47.57;
const lon = 19.04;

function point(id: string, pLat: number, pLon: number): TrackPoint {
  return {
    id,
    lat: pLat,
    lon: pLon,
    type: "smooth",
    eleMode: "terrain",
    eleManual: null,
    bankingDeg: 0,
    widthM: 12,
    locked: false,
  };
}

function metersToLat(m: number): number {
  return m / 111_320;
}

function metersToLon(m: number): number {
  return m / (111_320 * Math.cos((lat * Math.PI) / 180));
}

function circle(radiusM: number, count = 24): TrackPoint[] {
  const dLat = metersToLat(radiusM);
  const dLon = metersToLon(radiusM);

  return Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2;
    return point(
      `c${index}`,
      lat + Math.sin(angle) * dLat,
      lon + Math.cos(angle) * dLon,
    );
  });
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function radiusOf(curvature: number): number {
  return 1 / Math.max(1e-9, Math.abs(curvature));
}

describe("curvatureSeries", () => {
  it("recovers the curvature of a circle instead of halving it", () => {
    const radius = 60;
    const samples = sampleTrack(circle(radius), true);
    const curvature = curvatureSeries(samples, true).map(Math.abs);

    expect(median(curvature)).toBeCloseTo(1 / radius, 2);
  });

  it("keeps the radius of a sparse circle and a sparse hairpin", () => {
    // Eight control points are enough to describe a circle, but the raw
    // three-point curvature of the interpolated spline would still be noisy.
    for (const radius of [30, 200]) {
      const samples = sampleTrack(circle(radius, 8), true);
      const curvature = curvatureSeries(samples, true).map(Math.abs);

      expect(median(curvature)).toBeCloseTo(1 / radius, 2);
    }
  });

  it("measures a sparse corner at corner scale instead of a spline kink", () => {
    // A right-angle bend with 100 m arms. The interpolated spline has a sharp
    // vertex, but a car would drive through a corner of a few tens of metres.
    const points = [
      point("a", lat, lon),
      point("b", lat, lon + metersToLon(100)),
      point("c", lat - metersToLat(100), lon + metersToLon(100)),
      point("d", lat - metersToLat(100), lon + metersToLon(300)),
      point("e", lat - metersToLat(200), lon + metersToLon(300)),
      point("f", lat - metersToLat(200), lon),
    ];
    const curvature = curvatureSeries(sampleTrack(points, true), true).map(
      Math.abs,
    );

    const tightestRadius = radiusOf(Math.max(...curvature));
    expect(tightestRadius).toBeGreaterThan(20);
    expect(tightestRadius).toBeLessThan(100);
  });

  it("keeps the sign of a turn", () => {
    const samples = sampleTrack(circle(60), true);
    // The test circle is counter-clockwise, i.e. a series of left turns.
    // Compass bearings decrease through a left turn, so the sign is negative.
    const curvature = curvatureSeries(samples, true);

    expect(median(curvature)).toBeLessThan(0);
  });
});
