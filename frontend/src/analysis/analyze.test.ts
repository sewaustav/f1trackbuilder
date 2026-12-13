import { describe, expect, it } from "vitest";

import { analyzeTrack, EMPTY_ANALYSIS } from "./analyze";
import {
  DEFAULT_CAR,
  DEFAULT_LINE_SETTINGS,
  type CarParams,
  type TrackPoint,
} from "../model/types";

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

const rectangle = [
  point("p1", 47.57, 19.04),
  point("p2", 47.57, 19.05),
  point("p3", 47.58, 19.05),
  point("p4", 47.58, 19.04),
];

/** A closed circle with a radius small enough that corners limit the lap. */
function circle(radiusM: number, count = 16): TrackPoint[] {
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

const tightCircle = circle(60);

function withElevation(points: TrackPoint[], stepM: number): TrackPoint[] {
  return points.map((point, index) => ({
    ...point,
    eleMode: "manual",
    eleManual: index * stepM,
  }));
}

function car(overrides: Partial<CarParams> = {}): CarParams {
  return { ...DEFAULT_CAR, ...overrides };
}

describe("analyzeTrack", () => {
  it("returns the empty analysis for fewer than two points", () => {
    expect(analyzeTrack([], true, DEFAULT_CAR)).toBe(EMPTY_ANALYSIS);
    expect(analyzeTrack([rectangle[0]], true, DEFAULT_CAR)).toBe(EMPTY_ANALYSIS);
  });

  it("is deterministic for identical inputs", () => {
    const first = analyzeTrack(rectangle, true, DEFAULT_CAR);
    const second = analyzeTrack(rectangle, true, DEFAULT_CAR);
    expect(second).toEqual(first);

    const seeded = {
      mode: "curvature" as const,
      iterations: 32,
      seed: 7,
    };
    const a = analyzeTrack(rectangle, true, DEFAULT_CAR, {
      lineSettings: seeded,
    });
    const b = analyzeTrack(rectangle, true, DEFAULT_CAR, {
      lineSettings: { ...seeded },
    });
    expect(b).toEqual(a);
    expect(a.lineSeed).toBe(7);
  });

  it("produces finite speeds and a consistent lap summary on a closed lap", () => {
    const analysis = analyzeTrack(rectangle, true, DEFAULT_CAR);
    const stations = analysis.profile.stations.length;

    expect(analysis.lapTimeS).toBeGreaterThan(0);
    expect(analysis.speedKph).toHaveLength(stations);
    expect(analysis.longAccelMS2).toHaveLength(stations);
    expect(analysis.throttle).toHaveLength(stations);
    expect(analysis.brake).toHaveLength(stations);

    for (const speed of analysis.speedKph) {
      expect(Number.isFinite(speed)).toBe(true);
      expect(speed).toBeGreaterThanOrEqual(0);
      expect(speed).toBeLessThanOrEqual(DEFAULT_CAR.vmaxKph + 1e-6);
    }

    expect(analysis.avgSpeedKph).toBeCloseTo(
      (analysis.profile.lengthM / analysis.lapTimeS) * 3.6,
      6,
    );
    expect(analysis.topSpeedKph).toBeLessThanOrEqual(
      DEFAULT_CAR.vmaxKph + 1e-6,
    );
    // The closing sample duplicates station 0 on a closed lap.
    expect(analysis.speedKph[stations - 1]).toBeCloseTo(
      analysis.speedKph[0],
      9,
    );
  });

  it("keeps pedal telemetry within bounds and mutually exclusive", () => {
    const analysis = analyzeTrack(rectangle, true, DEFAULT_CAR);

    analysis.throttle.forEach((value, index) => {
      const brake = analysis.brake[index];
      expect(Number.isFinite(value)).toBe(true);
      expect(Number.isFinite(brake)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
      expect(brake).toBeGreaterThanOrEqual(0);
      expect(brake).toBeLessThanOrEqual(1);
      expect(value * brake).toBe(0);
      expect(Number.isFinite(analysis.longAccelMS2[index])).toBe(true);
    });
  });

  it("laps faster with more grip, braking and acceleration", () => {
    const base = analyzeTrack(tightCircle, true, DEFAULT_CAR);
    const faster = analyzeTrack(
      tightCircle,
      true,
      car({ mu: 2.4, accel: 16, brake: 60 }),
    );

    expect(faster.lapTimeS).toBeLessThan(base.lapTimeS);
  });

  it("laps faster when downforce raises cornering speed", () => {
    const base = analyzeTrack(tightCircle, true, DEFAULT_CAR);
    const noAero = analyzeTrack(tightCircle, true, car({ downforce: 0 }));

    expect(base.lapTimeS).toBeLessThan(noAero.lapTimeS);
  });

  it("respects the hard top-speed cap", () => {
    const capped = analyzeTrack(rectangle, true, car({ vmaxKph: 120 }));

    expect(capped.topSpeedKph).toBeLessThanOrEqual(120 + 1e-6);
    expect(capped.speedKph.every((speed) => speed <= 120 + 1e-6)).toBe(true);
  });

  it("slows uphill and gains speed downhill", () => {
    const open = rectangle.slice(0, 3);
    const flat = analyzeTrack(open, false, DEFAULT_CAR);
    const uphill = analyzeTrack(withElevation(open, 30), false, DEFAULT_CAR);
    const downhill = analyzeTrack(withElevation(open, -30), false, DEFAULT_CAR);

    expect(uphill.lapTimeS).toBeGreaterThan(flat.lapTimeS);
    expect(downhill.lapTimeS).toBeLessThan(flat.lapTimeS);
  });

  it("keeps lateral acceleration inside the tyre model cap", () => {
    const analysis = analyzeTrack(tightCircle, true, DEFAULT_CAR);

    expect(analysis.maxLateralG).toBeGreaterThan(0);
    expect(analysis.maxLateralG).toBeLessThanOrEqual(6 + 1e-6);
  });

  it("keeps one sample per station on an open run", () => {
    const analysis = analyzeTrack(rectangle.slice(0, 3), false, DEFAULT_CAR);
    const stations = analysis.profile.stations.length;

    expect(stations).toBeGreaterThan(1);
    expect(analysis.speedKph).toHaveLength(stations);
    expect(analysis.throttle).toHaveLength(stations);
    expect(analysis.brake).toHaveLength(stations);
    expect(analysis.lapTimeS).toBeGreaterThan(0);
    expect(analysis.lineMode).toBe(DEFAULT_LINE_SETTINGS.mode);
  });
});
