import { describe, expect, it } from "vitest";

import { sampleTrack } from "../geometry/spline";
import type { TrackPoint } from "../model/types";
import { curvatureSeries } from "./racing";

function point(id: string, lat: number, lon: number): TrackPoint {
  return {
    id,
    lat,
    lon,
    type: "smooth",
    eleMode: "terrain",
    eleManual: null,
    bankingDeg: 0,
    widthM: 12,
    locked: false,
  };
}

function circle(radiusM: number, count = 24): TrackPoint[] {
  const lat = 47.57;
  const lon = 19.04;
  const dLat = radiusM / 111_320;
  const dLon = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));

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

describe("curvatureSeries", () => {
  it("recovers the curvature of a circle instead of halving it", () => {
    const radius = 60;
    const samples = sampleTrack(circle(radius), true);
    const curvature = curvatureSeries(samples, true).map(Math.abs);

    expect(median(curvature)).toBeCloseTo(1 / radius, 2);
  });

  it("keeps the sign of the turn", () => {
    const samples = sampleTrack(circle(60), true);
    // The test circle is counter-clockwise, i.e. a series of left turns.
    // Compass bearings decrease through a left turn, so the sign is negative.
    const curvature = curvatureSeries(samples, true);

    expect(median(curvature)).toBeLessThan(0);
  });
});
