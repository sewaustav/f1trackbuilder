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

  it("ignores overrides that do not match an adjacent control pair", () => {
    const profile = buildProfile(points, true, [], [], [
      { fromId: "p1", toId: "p3", widthM: 30 },
    ]);

    for (const station of profile.stations) {
      expect(station.widthM).toBeCloseTo(12, 1);
    }
  });
});
