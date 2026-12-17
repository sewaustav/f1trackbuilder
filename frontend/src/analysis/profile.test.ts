import { describe, expect, it } from "vitest";

import { buildProfile } from "./profile";
import type { TrackPoint } from "../model/types";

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

const points = [
  point("p1", 47.57, 19.04),
  point("p2", 47.57, 19.05),
  point("p3", 47.58, 19.05),
  point("p4", 47.58, 19.04),
];

function stationAt(profile: ReturnType<typeof buildProfile>, s: number) {
  return profile.stations.reduce((best, station) =>
    Math.abs(station.s - s) < Math.abs(best.s - s) ? station : best,
  );
}

describe("buildProfile segment overrides", () => {
  it("applies width, banking and elevation only to the selected segment", () => {
    const profile = buildProfile(points, true, [], [], [
      {
        fromId: "p1",
        toId: "p2",
        widthM: 20,
        bankingOverrideDeg: 12,
        eleOverride: 50,
      },
    ]);

    const firstMid = (profile.controlS[0] + profile.controlS[1]) / 2;
    const overridden = stationAt(profile, firstMid);
    expect(overridden.widthM).toBeCloseTo(20, 1);
    expect(overridden.bankingDeg).toBeCloseTo(12, 1);
    expect(overridden.ele).toBeCloseTo(50, 1);

    const thirdMid = (profile.controlS[2] + profile.controlS[3]) / 2;
    const untouched = stationAt(profile, thirdMid);
    expect(untouched.widthM).toBeCloseTo(12, 1);
    expect(untouched.bankingDeg).toBeCloseTo(0, 1);
  });

  it("applies surface grip factors from points and segment overrides", () => {
    const surfaced: TrackPoint[] = points.map((p, i) =>
      i === 1 ? { ...p, surface: "asphalt_grippy" } : p,
    );
    const profile = buildProfile(surfaced, true, [], [], [
      { fromId: "p3", toId: "p4", surface: "asphalt_worn" },
    ]);

    expect(stationAt(profile, profile.controlS[0]).surfaceGripFactor).toBeCloseTo(1.0, 6);
    expect(stationAt(profile, profile.controlS[1]).surfaceGripFactor).toBeCloseTo(1.08, 6);
    const segMid = (profile.controlS[2] + profile.controlS[3]) / 2;
    expect(stationAt(profile, segMid).surfaceGripFactor).toBeCloseTo(0.92, 1);
  });

  it("ignores overrides that do not match an adjacent control pair", () => {
    const profile = buildProfile(points, true, [], [], [
      { fromId: "p1", toId: "p3", widthM: 30 },
    ]);

    for (const station of profile.stations) {
      expect(station.widthM).toBeCloseTo(12, 1);
    }
  });
});

describe("buildProfile curvature", () => {
  it("reports the true radius of a circle", () => {
    const radiusM = 60;
    const lat = 47.57;
    const lon = 19.04;
    const dLat = radiusM / 111_320;
    const dLon = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));
    const circle = Array.from({ length: 24 }, (_, index) => {
      const angle = (index / 24) * Math.PI * 2;
      return point(
        `c${index}`,
        lat + Math.sin(angle) * dLat,
        lon + Math.cos(angle) * dLon,
      );
    });

    const profile = buildProfile(circle, true, []);
    const error = Math.abs(profile.stations[10].radiusM - radiusM) / radiusM;
    expect(error).toBeLessThan(0.03);
  });
});

describe("buildProfile default width deltas", () => {
  it("applies point width deltas relative to the project default", () => {
    const pts = [
      { ...point("p1", 47.57, 19.04), widthDeltaM: 0 },
      { ...point("p2", 47.57, 19.05), widthDeltaM: 2 },
      { ...point("p3", 47.58, 19.05), widthDeltaM: 0 },
      { ...point("p4", 47.58, 19.04), widthDeltaM: 0 },
    ];
    const profile = buildProfile(pts, true, [], [], [], 11);
    expect(stationAt(profile, profile.controlS[1]).widthM).toBeCloseTo(13, 1);
    expect(stationAt(profile, profile.controlS[0]).widthM).toBeCloseTo(11, 1);
  });
});
